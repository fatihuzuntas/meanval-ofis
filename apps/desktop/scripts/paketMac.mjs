import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, chmod, copyFile, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const swiftKoku = fileURLToPath(new URL('../../../tools/ofis-mac/', import.meta.url));
const kokYardimciKoku = fileURLToPath(new URL('../../../tools/meanval-kok/', import.meta.url));
const calistir = promisify(execFile);
const CLT = '/Library/Developer/CommandLineTools';
const CLT_SWIFT = join(CLT, 'usr/include/swift');
const varMi = (yol) => access(yol).then(() => true, () => false);

// Eksik CLT güncellemesi eski sürümden sahipsiz dosya bırakabilir (kurulum.md §8): Swift 5.10'dan kalan
// `PackageDescription.swiftmodule/*.private.swiftinterface` manifesti bağlatmaz (`swift build` düşer) ve eski
// `module.modulemap` yenisi `bridging.modulemap` ile SwiftBridging'i iki kez tanımlar. Bu durumda tek dosya
// swiftc ile derlenir; sistem dosyasına dokunmadan VFS overlay ile ikinci tanım boş gösterilir.
async function swiftcIleDerle(derleme, hedef, kaynakDosyalari, ekArgumanlar = [], env = process.env) {
  const cikti = join(derleme, hedef);
  const args = ['-O', '-target', 'arm64-apple-macosx14.0', ...kaynakDosyalari, '-o', cikti, ...ekArgumanlar];
  if (await varMi(join(CLT_SWIFT, 'module.modulemap')) && await varMi(join(CLT_SWIFT, 'bridging.modulemap'))) {
    const bos = join(derleme, 'bos.modulemap');
    const overlay = join(derleme, 'overlay.json');
    await writeFile(bos, '');
    await writeFile(overlay, JSON.stringify({
      version: 0, 'case-sensitive': 'false',
      roots: [{ type: 'directory', name: CLT_SWIFT, contents: [{ type: 'file', name: 'bridging.modulemap', 'external-contents': bos }] }],
    }));
    args.unshift('-vfsoverlay', overlay);
  }
  await calistir('swiftc', args, { timeout: 180_000, env });
  if (!(await stat(cikti)).isFile()) throw new Error(`swiftc çıktısında ${hedef} bulunamadı`);
  return cikti;
}

async function kokYardimciPaketle(derleme, kaynaklar) {
  let yol;
  try {
    const kaynakDosyalari = ['main.swift', 'Dogrulama.swift', 'Durum.swift', 'Surec.swift']
      .map((dosya) => join(kokYardimciKoku, dosya));
    const env = await varMi(CLT) ? { ...process.env, DEVELOPER_DIR: CLT } : process.env;
    yol = await swiftcIleDerle(derleme, 'meanval-kok', kaynakDosyalari,
      ['-module-cache-path', join(derleme, 'kok-moduller')], env);
  } catch (hata) {
    const neden = hata instanceof Error ? hata.message.trim() : String(hata);
    console.log(`[paket] Uyarı: meanval-kok derlenemedi. Paketleme kök yardımcı olmadan sürüyor.\n${neden}`);
    return;
  }
  const ikili = join(kaynaklar, 'meanval-kok');
  await copyFile(yol, ikili);
  await chmod(ikili, 0o755);
}

// afterPack, uygulama imzalanmadan önce çalışır.
export default async function paketMac({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'darwin') return;
  const kaynaklar = join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources');
  // Gömülü terminal: node-pty spawn-helper'ı çalıştırılamazsa her pty `posix_spawnp failed` verir (S16 §2).
  // Takvim yardımcısının uyar-ve-sür deseninin aksine burada paketleme durur.
  const spawnYardimcisi = join(kaynaklar, 'host', 'node_modules', 'node-pty', 'prebuilds', 'darwin-arm64', 'spawn-helper');
  try {
    await access(spawnYardimcisi, constants.X_OK);
  } catch {
    throw new Error(`[paket] node-pty spawn-helper çalıştırılabilir değil ya da yok: ${spawnYardimcisi}. Önce \`pnpm --filter @ofis/host bundle\`.`);
  }
  const ikili = join(kaynaklar, 'ofis-mac');
  const bag = join(kaynaklar, 'host', 'ofis-mac');
  const derleme = await mkdtemp(join(tmpdir(), 'ofis-mac-paket-'));
  try {
    const args = ['build', '-c', 'release', '--arch', 'arm64', '--scratch-path', derleme];
    const secenekler = { cwd: swiftKoku, timeout: 120_000 };
    let yol;
    try {
      await calistir('swift', args, secenekler);
      const cikti = (await calistir('swift', [...args, '--show-bin-path'], secenekler)).stdout.trim();
      if (!isAbsolute(cikti)) throw new Error('Swift çıktı dizini bulunamadı');
      yol = join(cikti, 'ofis-mac');
      if (!(await stat(yol)).isFile()) throw new Error('Swift çıktısında ofis-mac bulunamadı');
    } catch (hata) {
      const neden = hata instanceof Error ? hata.message.trim() : String(hata);
      try {
        yol = await swiftcIleDerle(derleme, 'ofis-mac', [join(swiftKoku, 'Sources', 'ofis-mac', 'main.swift')], [
          '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', join(swiftKoku, 'Info.plist'),
        ]);
        console.warn('[paket] swift build başarısız; ofis-mac swiftc ile derlendi.');
      } catch (yedek) {
        yol = undefined;
        const yedekNeden = yedek instanceof Error ? yedek.message.trim() : String(yedek);
        console.warn(`[paket] ofis-mac derlenemedi. Paketleme takvim yardımcısı olmadan sürüyor.\n${neden}\n${yedekNeden}`);
      }
    }
    if (yol !== undefined) {
      await copyFile(yol, ikili);
      await chmod(ikili, 0o755);
      // Host, yardımcısını host.mjs dosyasının yanında arar.
      await symlink('../ofis-mac', bag);
    }
    await kokYardimciPaketle(derleme, kaynaklar);
  } finally {
    await rm(derleme, { recursive: true, force: true });
  }
}

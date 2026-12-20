// Host'u tek dosyaya paketler (plan §3.4, S6): dist/paket/host.mjs + ayrı sourcemap.
// Claude Agent SDK paketin DIŞINDA bırakılır ve gömülü ikili paketiyle birlikte
// dist/paket/node_modules altına kopyalanır. SDK ikiliyi kendi import.meta.url'sinden
// createRequire ile çözdüğü için (docs/spike/s1-claude.md §1) yan yana durmaları yeter;
// pathToClaudeCodeExecutable gerekmez. Sistem Node'u asar okuyamaz: hepsi asar dışında kalır.
//
// SDK kaynağı: önce @ofis/host'un kendi bağımlılığı; yoksa OFIS_SDK_KOKU (içinde
// node_modules/@anthropic-ai/claude-agent-sdk bulunan dizin). İkisi de yoksa paketleme durur.
//
// Coolify MCP (@masonator/coolify-mcp) host'a gömülmez: koşu başına ayrı süreç olarak host'un
// Node'uyla çalışır. Paket ve çalışma zamanı bağımlılıkları dist/paket/coolify-mcp/node_modules
// altına düz kopyalanır (varlıklar: dist/data, package.json dahil); çalışma anında npm yok.
//
// node-pty (gömülü terminal, S16 §2) external: yalnız package.json, lib/ ve bu platformun prebuild'i
// dist/paket/node_modules/node-pty'ye kopyalanır (win32 pdb'leri ve kaynaklar dışarıda). Tarball'da
// spawn-helper 0644 gelir; 0755 yalnız KOPYAYA verilir (pnpm deposu sabit bağdır, ona chmod yok).
// Geliştirme host'u da bu kopyayı çözer (src/terminal/ptyYukle.ts).
import { constants, realpathSync } from 'node:fs';
import { access, chmod, cp, mkdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const SDK = '@anthropic-ai/claude-agent-sdk';
const PLATFORM_PAKETI = `${SDK}-${process.platform}-${process.arch}`;

const COOLIFY_MCP = '@masonator/coolify-mcp';
const COOLIFY_MCP_GIRIS = join('dist', 'index.js');

const NODE_PTY = 'node-pty';
const PTY_PREBUILD = join('prebuilds', `${process.platform}-${process.arch}`);

const kok = dirname(fileURLToPath(import.meta.url));
const cikti = join(kok, 'dist', 'paket');
const hostDosyasi = join(cikti, 'host.mjs');
const yoneticiDosyasi = join(cikti, 'ofis-yonetici.mjs');

/** SDK'nın kullandığı çözümün aynısı: ana giriş → yanındaki platform paketindeki `claude`. */
function sdkCoz(baslangic) {
  const sdkGiris = createRequire(baslangic).resolve(SDK);
  const ikili = createRequire(sdkGiris).resolve(`${PLATFORM_PAKETI}/claude`);
  return { sdkGiris, ikili };
}

/** Paket kökü: `node_modules/<ad>` dizini (dosya yolundan geriye doğru). */
function paketKoku(dosya, ad) {
  const parca = `${sep}node_modules${sep}${ad.split('/').join(sep)}${sep}`;
  const i = dosya.lastIndexOf(parca);
  if (i < 0) throw new Error(`${ad} paket kökü bulunamadı: ${dosya}`);
  return dosya.slice(0, i + parca.length - 1);
}

function sdkKaynagi() {
  const adaylar = [join(kok, 'package.json')];
  const ortam = process.env['OFIS_SDK_KOKU'];
  if (ortam !== undefined && ortam.length > 0) adaylar.push(join(resolve(ortam), 'package.json'));
  for (const aday of adaylar) {
    try {
      const { sdkGiris, ikili } = sdkCoz(aday);
      return { sdk: paketKoku(sdkGiris, SDK), platform: paketKoku(ikili, PLATFORM_PAKETI), aday };
    } catch {
      // sıradaki aday
    }
  }
  throw new Error(
    `${SDK} çözülemedi. @ofis/host bağımlılığı olarak ekleyin ya da OFIS_SDK_KOKU verin (denenen: ${adaylar.join(', ')}).`,
  );
}

async function surum(dizin) {
  return JSON.parse(await readFile(join(dizin, 'package.json'), 'utf8')).version;
}

/** Node çözümü: başlangıçtan yukarı doğru ilk `node_modules/<ad>` (pnpm deposunda gerçek yol). */
async function paketBul(baslangic, ad) {
  for (let dizin = baslangic; ; dizin = dirname(dizin)) {
    const aday = join(dizin, 'node_modules', ...ad.split('/'));
    try {
      await access(join(aday, 'package.json'));
      return await realpath(aday);
    } catch {
      if (dirname(dizin) === dizin) throw new Error(`${ad} bulunamadı (başlangıç: ${baslangic})`);
    }
  }
}

/** Paket + `dependencies` kapanışı; aynı adın iki sürümü düz kopyada sığmaz, paketleme durur. */
async function bagimlilikKapanisi(baslangic, ad) {
  const paketler = new Map();
  const kuyruk = [{ ad, nereden: baslangic }];
  while (kuyruk.length > 0) {
    const { ad: siradaki, nereden } = kuyruk.shift();
    const dizin = await paketBul(nereden, siradaki);
    const bilgi = JSON.parse(await readFile(join(dizin, 'package.json'), 'utf8'));
    const onceki = paketler.get(siradaki);
    if (onceki !== undefined) {
      if (onceki.surum !== bilgi.version) {
        throw new Error(`${siradaki} iki sürümde gerekli (${onceki.surum}, ${bilgi.version}); düz kopya olmaz.`);
      }
      continue;
    }
    paketler.set(siradaki, { dizin, surum: bilgi.version });
    for (const bagimlilik of Object.keys(bilgi.dependencies ?? {})) kuyruk.push({ ad: bagimlilik, nereden: dizin });
  }
  return paketler;
}

/**
 * node-pty çalışma zamanı kopyası: yalnız package.json, lib/ ve bu platformun prebuild'i
 * `<hedefModuller>/node-pty` altına; spawn-helper 0755 ve X_OK doğrulanır. Kopyanın yolunu döndürür.
 * Testler de geçici dizinde bunu çağırır (test/terminal/paket.test.ts).
 */
export async function ptyKopyala(hedefModuller) {
  // node-addon-api yalnız derlemede gerekir, kopyalanmaz.
  const ptyKaynak = await paketBul(kok, NODE_PTY);
  const ptyHedef = join(hedefModuller, NODE_PTY);
  for (const parca of ['package.json', 'lib', PTY_PREBUILD]) {
    await cp(join(ptyKaynak, parca), join(ptyHedef, parca), { recursive: true, dereference: true });
  }
  const spawnYardimcisi = join(ptyHedef, PTY_PREBUILD, 'spawn-helper');
  await chmod(spawnYardimcisi, 0o755);
  await access(spawnYardimcisi, constants.X_OK);
  return ptyHedef;
}

async function paketle() {
  await rm(cikti, { recursive: true, force: true });
  await mkdir(cikti, { recursive: true });

  const sonuc = await build({
    entryPoints: [join(kok, 'src', 'main.ts')],
    outfile: hostDosyasi,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    // Kaynak koşulu: @ofis/contracts derlenmeden src'den paketlenir (tsconfig customConditions ile aynı).
    conditions: ['@ofis/kaynak'],
    // Coolify MCP ayrı süreçtir; kaynak onu içe aktarmaz, yine de paketlenmesin.
    external: [SDK, `${SDK}/*`, COOLIFY_MCP, NODE_PTY],
    sourcemap: 'linked',
    legalComments: 'none',
    logLevel: 'warning',
    metafile: true,
    // Paketlenen CJS bağımlılıkları yerleşik modülleri require ile isteyebilir.
    banner: { js: "import { createRequire as __ofisRequire } from 'node:module';\nconst require = __ofisRequire(import.meta.url);" },
  });

  // Yönetici istemcisi: bağımlılıksız tek dosya; shebang kaynaktan gelir, çalıştırılabilir yapılır.
  await build({
    entryPoints: [join(kok, 'src', 'yonetici', 'istemci.ts')],
    outfile: yoneticiDosyasi,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    conditions: ['@ofis/kaynak'],
    legalComments: 'none',
    logLevel: 'warning',
  });
  await chmod(yoneticiDosyasi, 0o755);
  await access(yoneticiDosyasi, constants.X_OK);

  const kaynak = sdkKaynagi();
  const hedefModuller = join(cikti, 'node_modules');
  const sdkHedef = join(hedefModuller, ...SDK.split('/'));
  const platformHedef = join(hedefModuller, ...PLATFORM_PAKETI.split('/'));
  // pnpm sembolik bağlarını çöz; asar dışı kopya bağ içermemeli.
  await cp(kaynak.sdk, sdkHedef, { recursive: true, dereference: true });
  await cp(kaynak.platform, platformHedef, { recursive: true, dereference: true });

  // Doğrulama: paketlenmiş host.mjs konumundan SDK ve ikili, kopyanın İÇİNDE çözülmeli.
  const { ikili } = sdkCoz(hostDosyasi);
  if (relative(cikti, ikili).startsWith('..')) throw new Error(`İkili paket dışında çözüldü: ${ikili}`);
  await access(ikili, constants.X_OK);
  const [sdkSurum, platformSurum] = await Promise.all([surum(sdkHedef), surum(platformHedef)]);
  if (sdkSurum !== platformSurum) throw new Error(`Sürüm uyuşmazlığı: SDK ${sdkSurum}, ikili ${platformSurum}`);

  // node-pty: yalnız çalışma zamanı parçaları.
  const ptyHedef = await ptyKopyala(hedefModuller);
  // Duman: host.mjs konumundan çözülen node-pty kopyanın İÇİNDE olmalı ve /usr/bin/true 0 ile çıkmalı.
  const ptyGiris = createRequire(hostDosyasi).resolve(NODE_PTY);
  if (relative(cikti, ptyGiris).startsWith('..')) throw new Error(`node-pty paket dışında çözüldü: ${ptyGiris}`);
  const ptyCikis = await new Promise((tamam, hata) => {
    const zaman = setTimeout(() => hata(new Error('node-pty duman testi zaman aşımı')), 10_000);
    const pty = createRequire(hostDosyasi)(NODE_PTY).spawn('/usr/bin/true', [], {});
    pty.onExit(({ exitCode }) => {
      clearTimeout(zaman);
      tamam(exitCode);
    });
  });
  if (ptyCikis !== 0) throw new Error(`node-pty duman testi başarısız: çıkış ${ptyCikis}`);

  // Coolify MCP: kapanış asar dışı ayrı ağaca; host.mjs'nin yanındaki coolify-mcp/ altından çözülür.
  // Yol mcpPaketi.ts `COOLIFY_MCP_PAKET_ALT_DIZINI` ve electron-builder.yml ile aynı (coolifyMcpPaketi.test.ts sınar).
  const coolifyKok = join(cikti, 'coolify-mcp');
  const coolifyPaketleri = await bagimlilikKapanisi(kok, COOLIFY_MCP);
  for (const [ad, { dizin }] of coolifyPaketleri) {
    await cp(dizin, join(coolifyKok, 'node_modules', ...ad.split('/')), { recursive: true, dereference: true });
  }
  // Doğrulama: giriş dosyası var ve her bağımlılık kopyanın İÇİNDE çözülüyor.
  const coolifyHedef = join(coolifyKok, 'node_modules', ...COOLIFY_MCP.split('/'));
  await access(join(coolifyHedef, COOLIFY_MCP_GIRIS), constants.R_OK);
  for (const ad of coolifyPaketleri.keys()) {
    const cozulen = await paketBul(coolifyHedef, ad);
    if (relative(await realpath(coolifyKok), cozulen).startsWith('..')) throw new Error(`${ad} paket dışında çözüldü: ${cozulen}`);
  }

  const boyut = (await stat(hostDosyasi)).size;
  const girdiSayisi = Object.keys(sonuc.metafile.inputs).length;
  console.log(`host.mjs ${(boyut / 1024).toFixed(0)} KiB (${girdiSayisi} girdi) → ${relative(kok, hostDosyasi)}`);
  console.log(`ofis-yonetici.mjs ${((await stat(yoneticiDosyasi)).size / 1024).toFixed(0)} KiB → ${relative(kok, yoneticiDosyasi)}`);
  console.log(`SDK ${sdkSurum} (${relative(kok, kaynak.aday)}) → ${relative(kok, ikili)}`);
  console.log(`node-pty ${await surum(ptyHedef)} (${PTY_PREBUILD}, duman çıkış 0) → ${relative(kok, ptyHedef)}`);
  console.log(`Coolify MCP ${await surum(coolifyHedef)} (${coolifyPaketleri.size} paket) → ${relative(kok, coolifyKok)}`);
}

// Paketleme yalnız betik doğrudan çalıştırılınca koşar; testler ptyKopyala'yı içe aktarır.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await paketle();
}

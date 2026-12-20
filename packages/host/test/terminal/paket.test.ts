// node-pty paketleme ve geliştirme yolu (S16 §1-2): kopya içeriği, spawn-helper modu, duman spawn'ı.
import { accessSync, constants, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { type NodePty, ptyAdaylari, ptyPaketiSec, ptyYukle, spawnYardimcisiYolu } from '../../src/terminal/ptyYukle.js';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const ESBUILD_URL = pathToFileURL(join(KOK, 'packages', 'host', 'esbuild.config.mjs')).href;
const PREBUILD = `prebuilds/${process.platform}-${process.arch}`;

const geciciler: string[] = [];
afterEach(async () => {
  for (const d of geciciler.splice(0)) await rm(d, { recursive: true, force: true });
});

/** Sahte node-pty kökü: istenen yerel dizinde pty.node ve verilen modda spawn-helper. */
async function sahtePaket(mod: number, dizin = PREBUILD): Promise<string> {
  const kok = await mkdtemp(join(tmpdir(), 'pty-yukle-'));
  geciciler.push(kok);
  await mkdir(join(kok, dizin), { recursive: true });
  await writeFile(join(kok, dizin, 'pty.node'), '');
  await writeFile(join(kok, dizin, 'spawn-helper'), '');
  await chmod(join(kok, dizin, 'spawn-helper'), mod);
  return kok;
}

function dosyalar(dizin: string): string[] {
  return readdirSync(dizin, { withFileTypes: true, recursive: true })
    .filter((g) => g.isFile())
    .map((g) => relative(dizin, join(g.parentPath, g.name)));
}

/** /usr/bin/true'yu pty'de açar, çıkış kodunu döndürür. */
function dumanCikisi(pty: NodePty): Promise<number> {
  return new Promise((tamam, hata) => {
    const zaman = setTimeout(() => hata(new Error('pty çıkmadı')), 10_000);
    pty.spawn('/usr/bin/true', [], {}).onExit(({ exitCode }) => {
      clearTimeout(zaman);
      tamam(exitCode);
    });
  });
}

describe('ptyPaketiSec', () => {
  it('spawn-helper 0644 olan kopyayı seçmez, ne yapılacağını söyler', async () => {
    const kok = await sahtePaket(0o644);
    expect(() => ptyPaketiSec([kok])).toThrow(/pnpm --filter @ofis\/host bundle/);
  });

  it('çalıştırılabilir ilk adayı seçer; pty.node olmayan aday atlanır', async () => {
    const bos = await mkdtemp(join(tmpdir(), 'pty-bos-'));
    geciciler.push(bos);
    const kapali = await sahtePaket(0o644);
    const acik = await sahtePaket(0o755);
    expect(ptyPaketiSec([bos, kapali, acik])).toBe(acik);
  });

  it('node-pty arama sırası: build/Release prebuild\'den önce gelir', async () => {
    const kok = await sahtePaket(0o755, 'build/Release');
    expect(spawnYardimcisiYolu(kok)).toBe(join(kok, 'build', 'Release', 'spawn-helper'));
  });
});

describe('paketleme kaynakları', () => {
  it('esbuild node-pty’yi dışarıda tutar, yalnız çalışma zamanı parçalarını kopyalar ve 0755 verir', () => {
    const esbuild = readFileSync(join(KOK, 'packages', 'host', 'esbuild.config.mjs'), 'utf8');
    expect(esbuild).toContain('external: [SDK, `${SDK}/*`, COOLIFY_MCP, NODE_PTY]');
    expect(esbuild).toContain("['package.json', 'lib', PTY_PREBUILD]");
    expect(esbuild).toContain('await chmod(spawnYardimcisi, 0o755);');
  });

  it('electron-builder kopyayı host/node_modules altına, paketMac spawn-helper’ı X_OK ile sınar', () => {
    const yml = readFileSync(join(KOK, 'apps', 'desktop', 'electron-builder.yml'), 'utf8');
    expect(yml).toContain('from: ../../packages/host/dist/paket/node_modules');
    expect(yml).toContain('to: host/node_modules');
    const paketMac = readFileSync(join(KOK, 'apps', 'desktop', 'scripts', 'paketMac.mjs'), 'utf8');
    expect(paketMac).toContain("'host', 'node_modules', 'node-pty', 'prebuilds', 'darwin-arm64', 'spawn-helper'");
    expect(paketMac).toContain('constants.X_OK');
  });
});

// Kopya testleri bundle'a bağlı değil: geçici dizine esbuild.config.mjs'in ptyKopyala'sıyla üretilir.
// dist/paket/host.mjs'den çözüm paketBundle.test.ts'te (`pnpm --filter @ofis/host test:paket`).
describe('node-pty kopyası (ptyKopyala)', () => {
  type PtyKopyala = (hedefModuller: string) => Promise<string>;

  async function kopyaUret(): Promise<{ hostKoku: string; kopya: string }> {
    const hostKoku = await realpath(await mkdtemp(join(tmpdir(), 'pty-kopya-')));
    geciciler.push(hostKoku);
    const { ptyKopyala } = (await import(ESBUILD_URL)) as { ptyKopyala: PtyKopyala };
    return { hostKoku, kopya: await ptyKopyala(join(hostKoku, 'dist', 'paket', 'node_modules')) };
  }

  it('node-pty kopyasında yalnız package.json, lib/ ve bu platformun prebuild’i var; win32 yok', async () => {
    const liste = dosyalar((await kopyaUret()).kopya);
    expect(liste).toContain('package.json');
    expect(liste).toContain(join(PREBUILD, 'pty.node'));
    expect(liste).toContain(join(PREBUILD, 'spawn-helper'));
    for (const d of liste) {
      expect(d === 'package.json' || d.startsWith('lib/') || d.startsWith(`${PREBUILD}/`)).toBe(true);
      expect(d).not.toMatch(/win32|\.pdb$|\.dll$|\.exe$/);
    }
  });

  it('kopyadaki spawn-helper çalıştırılabilir', async () => {
    const { kopya } = await kopyaUret();
    expect(() => accessSync(join(kopya, PREBUILD, 'spawn-helper'), constants.X_OK)).not.toThrow();
  });

  it('geliştirme yolu: ptyYukle hazır kopyayı çözer ve spawn çalışır', async () => {
    // Geçici host kökünde Node çözümü yok; ptyAdaylari dist/paket kopyasını seçer.
    const { hostKoku, kopya } = await kopyaUret();
    const modulUrl = pathToFileURL(join(hostKoku, 'src', 'terminal', 'ptyYukle.ts')).href;
    const secilen = ptyPaketiSec(ptyAdaylari(modulUrl));
    expect(realpathSync(secilen)).toBe(realpathSync(kopya));
    expect(await dumanCikisi(ptyYukle(modulUrl))).toBe(0);
  }, 20_000);
});

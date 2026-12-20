// Host başlatma: giriş yolu, temiz ortam, --gelistirme bayrağı, bayat runtime.json yenileme ve gerçek detached spawn.
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hostArgumanlari,
  hostBaslatici,
  hostGirisSurumu,
  hostGirisYolu,
  hostOrtami,
  hostSurumuEskiMi,
  hostSureciBaslat,
  nodeBul,
  runtimeOku,
} from '../src/main/hostBaslatici.js';
import { HostVekili } from '../src/main/hostVekili.js';
import { istemciYollari } from '../src/main/yollar.js';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';

const HOST_KOKU = fileURLToPath(new URL('../../../packages/host/', import.meta.url));
const execFileAsync = promisify(execFile);

let dizin: string;
const pidler: number[] = [];
const vekiller: HostVekili[] = [];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ob-'));
});

afterEach(async () => {
  for (const v of vekiller.splice(0)) v.kapat();
  for (const pid of pidler.splice(0)) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // zaten çıkmış
    }
    await cikmasiniBekle(pid);
  }
  await rm(dizin, { recursive: true, force: true });
});

function yasiyorMu(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Yükte SIGTERM sonrası temiz kapanış birkaç saniye sürebilir; koşul yoklanır, pay geniş.
async function cikmasiniBekle(pid: number, ms = 15_000): Promise<void> {
  const bitis = Date.now() + ms;
  while (yasiyorMu(pid)) {
    if (Date.now() > bitis) throw new Error(`pid ${pid} çıkmadı`);
    await new Promise((coz) => setTimeout(coz, 25));
  }
}

async function runtimeYaz(dosya: string, icerik: unknown): Promise<string> {
  await writeFile(dosya, JSON.stringify(icerik));
  return dosya;
}

function durumBekle(v: HostVekili, kosul: (d: BaglantiDurumu) => boolean, ms = 15_000): Promise<BaglantiDurumu> {
  return new Promise((coz, reddet) => {
    let birak: (() => void) | null = null;
    let bitti = false;
    const zamanlayici = setTimeout(() => {
      birak?.();
      reddet(new Error(`Durum gelmedi; son: ${JSON.stringify(v.durum)}`));
    }, ms);
    birak = v.durumDinle((d) => {
      if (bitti || !kosul(d)) return;
      bitti = true;
      clearTimeout(zamanlayici);
      queueMicrotask(() => birak?.());
      coz(d);
    });
  });
}

describe('host giriş yolu, argümanlar ve ortam', () => {
  it('geliştirmede packages/host/dist/main.js, paketlemede Resources/host/host.mjs', () => {
    expect(hostGirisYolu({ paketli: false, uygulamaYolu: '/r/apps/desktop', kaynaklarYolu: '/x' })).toBe(
      '/r/packages/host/dist/main.js',
    );
    expect(hostGirisYolu({ paketli: true, uygulamaYolu: '/y', kaynaklarYolu: '/App/Contents/Resources' })).toBe(
      '/App/Contents/Resources/host/host.mjs',
    );
  });

  it('geliştirme kipinde --gelistirme bayrağı eklenir, üretimde eklenmez', () => {
    expect(hostArgumanlari({ hostGiris: '/h/main.js', veriDizini: '/v', gelistirme: true })).toEqual([
      '--disable-warning=ExperimentalWarning',
      '/h/main.js',
      '--veri-dizini',
      '/v',
      '--gelistirme',
    ]);
    expect(hostArgumanlari({ hostGiris: '/h/host.mjs', veriDizini: '/v', gelistirme: false })).toEqual([
      '--disable-warning=ExperimentalWarning',
      '/h/host.mjs',
      '--veri-dizini',
      '/v',
    ]);
  });

  it('temiz ortam: geliştirici değişkenleri ve SSH_AUTH_SOCK korunur; OFIS_/ELECTRON_/NODE_OPTIONS ve sırlar geçmez; PATH runtime’dan', () => {
    const ortam = hostOrtami(
      {
        HOME: '/Users/k',
        LANG: 'tr_TR.UTF-8',
        LC_ALL: 'C',
        SSH_AUTH_SOCK: '/private/tmp/com.apple.launchd.1/Listeners',
        NVM_DIR: '/Users/k/.nvm',
        PNPM_HOME: '/Users/k/Library/pnpm',
        JAVA_HOME: '/Library/Java/Home',
        HOMEBREW_PREFIX: '/opt/homebrew',
        XDG_CONFIG_HOME: '/Users/k/.config',
        XDG_SECRET_TOKEN: 'gizli',
        PATH: '/kirli',
        OFIS_VERI_DIZINI: '/v',
        ELECTRON_RUN_AS_NODE: '1',
        NODE_OPTIONS: '--require x',
        DYLD_INSERT_LIBRARIES: '/k.dylib',
        ANTHROPIC_API_KEY: 'gizli',
        GITHUB_TOKEN: 'gizli',
      },
      '/opt/node/bin:/usr/bin',
    );
    expect(ortam).toEqual({
      HOME: '/Users/k',
      LANG: 'tr_TR.UTF-8',
      LC_ALL: 'C',
      SSH_AUTH_SOCK: '/private/tmp/com.apple.launchd.1/Listeners',
      NVM_DIR: '/Users/k/.nvm',
      PNPM_HOME: '/Users/k/Library/pnpm',
      JAVA_HOME: '/Library/Java/Home',
      HOMEBREW_PREFIX: '/opt/homebrew',
      XDG_CONFIG_HOME: '/Users/k/.config',
      PATH: '/opt/node/bin:/usr/bin',
    });
    expect(hostOrtami({}, '')['PATH']).toBe('/usr/bin:/bin');

    // GUI açılışında process.env login kabuğu değişkenlerini taşımaz; runtime.ortam taban olarak eklenir,
    // canlı süreçteki SSH_AUTH_SOCK bayat runtime değerini ezer ve her iki kaynaktan da sırlar elenir.
    const birlesik = hostOrtami(
      { HOME: '/Users/k', SSH_AUTH_SOCK: '/tmp/canli.sock' },
      '/opt/node/bin',
      {
        NVM_DIR: '/Users/k/.nvm',
        PNPM_HOME: '/Users/k/Library/pnpm',
        SSH_AUTH_SOCK: '/tmp/bayat.sock',
        OPENAI_API_KEY: 'gizli',
        OFIS_VERI_DIZINI: '/kotu',
      },
    );
    expect(birlesik).toEqual({
      HOME: '/Users/k',
      NVM_DIR: '/Users/k/.nvm',
      PNPM_HOME: '/Users/k/Library/pnpm',
      SSH_AUTH_SOCK: '/tmp/canli.sock',
      PATH: '/opt/node/bin',
    });
  });
});

describe('runtime.json ve bayat keşif yenileme', () => {
  it('geçerli Node 24 yolunu ve izinli ortamı okur; sırları eler; yanlış sürüm/göreli yol/yok dosya null', async () => {
    const dosya = join(dizin, 'runtime.json');
    const gecerli = { path: '/p', binler: { node: process.execPath }, surumler: { node: '24.13.1' } };
    expect(await runtimeOku(await runtimeYaz(dosya, gecerli))).toEqual({ node: process.execPath, path: '/p' });
    expect(
      await runtimeOku(
        await runtimeYaz(dosya, {
          ...gecerli,
          ortam: { NVM_DIR: '/Users/k/.nvm', ANTHROPIC_API_KEY: 'gizli', NODE_OPTIONS: '--x' },
        }),
      ),
    ).toEqual({ node: process.execPath, path: '/p', ortam: { NVM_DIR: '/Users/k/.nvm' } });
    expect(await runtimeOku(await runtimeYaz(dosya, { ...gecerli, surumler: { node: '22.1.0' } }))).toBeNull();
    expect(await runtimeOku(await runtimeYaz(dosya, { ...gecerli, binler: { node: 'node' } }))).toBeNull();
    expect(await runtimeOku(await runtimeYaz(dosya, { ...gecerli, binler: { node: join(dizin, 'yok') } }))).toBeNull();
    expect(await runtimeOku(join(dizin, 'hic-yok.json'))).toBeNull();
    const bozuk = join(dizin, 'bozuk.json');
    await writeFile(bozuk, '{');
    expect(await runtimeOku(bozuk)).toBeNull();
  });

  it('runtime.json yoksa keşfi çalıştırır; keşif başarısızsa null ve bayat dosya silinir', async () => {
    const dosya = join(dizin, 'runtime.json');
    const kesfet = vi.fn(async () => ({
      ok: true as const,
      runtime: { path: '/k', binler: { node: '/n/node' }, surumler: { node: '24.0.0' } } as never,
    }));
    expect(await nodeBul(dosya, kesfet)).toEqual({ node: '/n/node', path: '/k' });
    expect(kesfet).toHaveBeenCalledWith(dosya);

    await runtimeYaz(dosya, { path: '/p', binler: { node: process.execPath }, surumler: { node: '24.13.1' } });
    expect(await nodeBul(dosya, async () => ({ ok: false, neden: 'node_surumu' }), { zorlaKesfet: true })).toBeNull();
    await expect(stat(dosya)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('bayat runtime.json ile başlatma 5 sn penceresinde bağlanamazsa yeniden keşif yapılır ve node_surumu duruma yansır', async () => {
    const veri = join(dizin, 'v-bayat');
    const yollar = istemciYollari({ veri });
    // Sahte giriş: Node 25 gibi hemen 69 ile çıkıp soket açmaz.
    const kaynaklar = join(dizin, 'res');
    const hostGiris = join(kaynaklar, 'host', 'host.mjs');
    await writeFile(join(dizin, 'cik69.mjs'), 'process.exit(69);\n');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(kaynaklar, 'host'), { recursive: true });
    await mkdir(veri, { recursive: true });
    await writeFile(hostGiris, 'process.exit(69);\n');
    await runtimeYaz(yollar.runtime, { path: '/p', binler: { node: process.execPath }, surumler: { node: '24.13.1' } });

    const kesfet = vi.fn(async () => ({ ok: false as const, neden: 'node_surumu' as const }));
    const vekili = new HostVekili({
      soketYolu: yollar.hostSock,
      tokenYolu: yollar.hostToken,
      baslatmaBeklemeMs: 80,
      denemeAraligiMs: 20,
      ilkGeriCekilmeMs: 20,
      hostuBaslat: hostBaslatici({
        yollar,
        giris: { paketli: true, uygulamaYolu: dizin, kaynaklarYolu: kaynaklar },
        kesfet,
      }),
    });
    vekiller.push(vekili);
    vekili.baslat();

    const hataDurumu = await durumBekle(vekili, (d) => d.durum === 'hata');
    expect(kesfet).toHaveBeenCalledTimes(1);
    expect(hataDurumu).toMatchObject({ durum: 'hata', kod: 'node_surumu' });
    await expect(stat(yollar.runtime)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('hostBaslatici geliştirmede --gelistirme geçirir, paketli kipte geçirmez', async () => {
    const veri = join(dizin, 'v-arg');
    const yollar = istemciYollari({ veri });
    const { mkdir } = await import('node:fs/promises');
    const kaynaklar = join(dizin, 'res2');
    await mkdir(join(kaynaklar, 'host'), { recursive: true });
    await mkdir(veri, { recursive: true });
    const cikti = join(dizin, 'argv.json');
    const betik = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(cikti)}, JSON.stringify(process.argv.slice(2)));\n`;
    await writeFile(join(kaynaklar, 'host', 'host.mjs'), betik);
    await runtimeYaz(yollar.runtime, { path: '/p', binler: { node: process.execPath }, surumler: { node: '24.13.1' } });

    const baslatGel = hostBaslatici({
      yollar,
      giris: { paketli: true, uygulamaYolu: dizin, kaynaklarYolu: kaynaklar },
      gelistirme: true,
    });
    await baslatGel();
    // Ayrık node süreci yükte geç başlar: dosya yoklanır, üst sınır geniş.
    const bitis = Date.now() + 15_000;
    let okunan: string[] | null = null;
    while (okunan === null) {
      try {
        okunan = JSON.parse(await readFile(cikti, 'utf8')) as string[];
      } catch {
        if (Date.now() > bitis) throw new Error('argv dosyası yazılmadı');
        await new Promise((coz) => setTimeout(coz, 20));
      }
    }
    expect(okunan).toEqual(['--veri-dizini', yollar.veri, '--gelistirme']);
  });
});

describe('gerçek host süreci', () => {
  it('detached başlar, log 0600, vekil bağlanır; vekil kapanınca host yaşar, SIGTERM ile temiz çıkar', async () => {
    const veri = join(dizin, 'v');
    const yollar = istemciYollari({ veri });
    const pid = await hostSureciBaslat({
      node: process.execPath,
      hostGiris: join(HOST_KOKU, 'src', 'main.ts'),
      veriDizini: yollar.veri,
      logDizini: yollar.loglar,
      logYolu: yollar.hostLog,
      ortam: hostOrtami(process.env, process.env['PATH'] ?? ''),
      gelistirme: true,
      onArgumanlar: [
        '--experimental-transform-types',
        '--conditions=@ofis/kaynak',
        '--import',
        join(HOST_KOKU, 'test', 'yardimci', 'ts-kanca.mjs'),
      ],
    });
    pidler.push(pid);
    // detached: kendi süreç grubunun lideri.
    const { stdout } = await execFileAsync('/bin/ps', ['-o', 'pgid=', '-p', String(pid)]);
    expect(Number(stdout.trim())).toBe(pid);

    // Varsayılan geri çekilme (250 ms → 10 sn, katlanarak) yükte yavaş açılan host'u 7,75 sn'den sonra
    // ancak 15,75 sn'de yeniden dener: aşağıdaki 15 sn sınırı host'u değil geri çekilmeyi ölçerdi.
    const vekili = new HostVekili({ soketYolu: yollar.hostSock, tokenYolu: yollar.hostToken, ilkGeriCekilmeMs: 50, enCokGeriCekilmeMs: 250 });
    vekiller.push(vekili);
    vekili.baslat();
    const bitis = Date.now() + 15_000;
    while (vekili.durum.durum !== 'bagli') {
      if (Date.now() > bitis) throw new Error(`bağlanamadı: ${JSON.stringify(vekili.durum)}`);
      await new Promise((coz) => setTimeout(coz, 50));
    }
    expect(await vekili.cagir('ofis.durum')).toMatchObject({ result: { protocolVersion: 1 }, modRev: 0 });
    vekili.kapat();
    await new Promise((coz) => setTimeout(coz, 200));
    expect(yasiyorMu(pid)).toBe(true);
    expect((await stat(yollar.hostLog)).mode & 0o777).toBe(0o600);
    expect((await stat(yollar.loglar)).mode & 0o777).toBe(0o700);

    process.kill(pid, 'SIGTERM');
    await cikmasiniBekle(pid);
    await expect(stat(yollar.hostSock)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 60_000);

  it('çalıştırılamayan node ile spawn hatası reddedilir', async () => {
    const sahte = join(dizin, 'node');
    await writeFile(sahte, 'x');
    await chmod(sahte, 0o600);
    await expect(
      hostSureciBaslat({
        node: sahte,
        hostGiris: '/yok.js',
        veriDizini: join(dizin, 'v2'),
        logDizini: join(dizin, 'v2', 'loglar'),
        logYolu: join(dizin, 'v2', 'loglar', 'host.log'),
        ortam: {},
      }),
    ).rejects.toThrow();
  });
});

describe('host sürüm denetimi (kusur 30)', () => {
  it('giriş dosyası özeti host `dosyaSurumu` ile aynı biçimde; okunamazsa null', async () => {
    const dosya = join(dizin, 'host.mjs');
    await writeFile(dosya, 'abc');
    // Sabit vektör: packages/host/test/senaryo/yasam.test.ts ile aynı.
    expect(await hostGirisSurumu(dosya)).toBe('icerik-ba7816bf8f01cfea');
    expect(await hostGirisSurumu(join(dizin, 'yok.mjs'))).toBeNull();
  });

  it('F8: geliştirme girişi (tsc `dist/main.js`) tüm dist `.js` ağacının özeti; paket/, .d.ts, .map girmez', async () => {
    const dist = join(dizin, 'dist');
    const yaz = async (yol: string, icerik: string): Promise<void> => {
      await mkdir(join(dist, yol, '..'), { recursive: true });
      await writeFile(join(dist, yol), icerik);
    };
    await yaz('main.js', 'abc');
    await yaz('alt/a.js', 'x');
    await yaz('alt/a.d.ts', 'yok sayılır');
    await yaz('alt/a.js.map', 'yok sayılır');
    await yaz('paket/host.mjs', 'yok sayılır');
    // Sabit vektör: packages/host/test/senaryo/yasam.test.ts ile aynı (`printf 'alt/a.js\0x\0main.js\0abc\0' | shasum -a 256`).
    expect(await hostGirisSurumu(join(dist, 'main.js'))).toBe('icerik-2ef199854404ae96');
    await yaz('alt/a.js', 'y');
    expect(await hostGirisSurumu(join(dist, 'main.js'))).not.toBe('icerik-2ef199854404ae96');
    expect(await hostGirisSurumu(join(dist, 'yok.js'))).toBeNull();
  });

  // Fable dalga 6 bulgu 6: host'un yüklediği `@ofis/*` dist ağaçları da sürüme girer; diğer bağımlılıklar girmez.
  it('F8: geliştirme sürümü workspace bağımlılıklarının dist `.js` ağacını da kapsar', async () => {
    const paketKok = join(dizin, 'host');
    const yaz = async (yol: string, icerik: string): Promise<void> => {
      await mkdir(join(paketKok, yol, '..'), { recursive: true });
      await writeFile(join(paketKok, yol), icerik);
    };
    await yaz('dist/main.js', 'abc');
    await yaz('dist/alt/a.js', 'x');
    await yaz('package.json', JSON.stringify({ dependencies: { '@ofis/contracts': 'workspace:*', zod: '^4' } }));
    await yaz('node_modules/@ofis/contracts/dist/index.js', 'c');
    await yaz('node_modules/@ofis/contracts/dist/index.d.ts', 'yok sayılır');
    await yaz('node_modules/zod/dist/index.js', 'yok sayılır');
    const giris = join(paketKok, 'dist', 'main.js');
    // Sabit vektör: packages/host/test/senaryo/yasam.test.ts ile aynı
    // (`printf 'alt/a.js\0x\0main.js\0abc\0@ofis/contracts/index.js\0c\0' | shasum -a 256`).
    expect(await hostGirisSurumu(giris)).toBe('icerik-a1101730ce6f9f38');
    await yaz('node_modules/@ofis/contracts/dist/index.js', 'd');
    expect(await hostGirisSurumu(giris)).not.toBe('icerik-a1101730ce6f9f38');
    await yaz('node_modules/@ofis/contracts/dist/index.js', 'c');
    await yaz('node_modules/zod/dist/index.js', 'değişti');
    expect(await hostGirisSurumu(giris)).toBe('icerik-a1101730ce6f9f38');
  });

  it('bağlanılan host başlatılacak girişten farklıysa eski sayılır; beklenen bilinmiyorsa karşılaştırılmaz', () => {
    expect(hostSurumuEskiMi('icerik-aaaa', 'icerik-bbbb')).toBe(true);
    expect(hostSurumuEskiMi('icerik-aaaa', 'icerik-aaaa')).toBe(false);
    expect(hostSurumuEskiMi('0.0.0', null)).toBe(false);
  });
});

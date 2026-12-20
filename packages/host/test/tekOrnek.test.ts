import { fork, spawn, type ChildProcess } from 'node:child_process';
import { chmod, lstat, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BaskaHostCanliHatasi, CIKIS_BASKA_HOST, soketYokla, surecKilidiAl, tekOrnekAl } from '../src/tekOrnek.js';
import { sahipNobetiKodu } from './yardimci/sahipNobeti.js';

let dizin: string;
let soketYolu: string;
let pidYolu: string;
let kilitYolu: string;
const sunucular: Server[] = [];

function dinleyen(yol: string): () => Promise<void> {
  return () =>
    new Promise((coz, reddet) => {
      const s = createServer((b) => b.destroy());
      s.once('error', reddet);
      s.listen(yol, () => {
        sunucular.push(s);
        coz();
      });
    });
}

/** SIGKILL ile ölen bir süreçten kalan bayat soket dosyası üretir; ölen sürecin pid'ini döndürür. */
async function bayatSoketUret(yol: string): Promise<number> {
  const cocuk = spawn(
    process.execPath,
    ['-e', `require('net').createServer().listen(${JSON.stringify(yol)}, () => console.log('hazir'))`],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  await new Promise<void>((coz) => cocuk.stdout.once('data', () => coz()));
  const bitti = new Promise<void>((coz) => cocuk.once('exit', () => coz()));
  cocuk.kill('SIGKILL');
  await bitti;
  expect((await lstat(yol)).isSocket()).toBe(true);
  return cocuk.pid ?? 999_999;
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ot-'));
  soketYolu = join(dizin, 'host.sock');
  pidYolu = join(dizin, 'host.pid');
  kilitYolu = join(dizin, 'host.kilit');
});

afterEach(async () => {
  for (const s of sunucular.splice(0)) await new Promise<void>((coz) => s.close(() => coz()));
  await rm(dizin, { recursive: true, force: true });
});

describe('soketYokla', () => {
  it('yok / canlı / bayat ayrımı', async () => {
    expect(await soketYokla(soketYolu)).toBe('yok');
    await dinleyen(soketYolu)();
    expect(await soketYokla(soketYolu)).toBe('canli');
    const bayat = join(dizin, 'b.sock');
    await bayatSoketUret(bayat);
    expect(await soketYokla(bayat)).toBe('bayat');
  });
});

/** Kilidi alıp tutan, sonra SIGKILL ile öldürülen gerçek süreç (süreç ömrüne bağlılık). */
async function kilitTutanSurec(yol: string): Promise<ChildProcess> {
  const kod = [
    sahipNobetiKodu(),
    "const { DatabaseSync } = require('node:sqlite');",
    `const d = new DatabaseSync(${JSON.stringify(yol)}, { timeout: 0 });`,
    "d.exec('PRAGMA locking_mode = EXCLUSIVE'); d.exec('BEGIN EXCLUSIVE');",
    "console.log('hazir'); setInterval(() => {}, 1000);",
  ].join('\n');
  const cocuk = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', kod], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((coz) => cocuk.stdout?.once('data', () => coz()));
  return cocuk;
}

async function oldur(cocuk: ChildProcess): Promise<void> {
  const bitti = new Promise<void>((coz) => cocuk.once('exit', () => coz()));
  cocuk.kill('SIGKILL');
  await bitti;
}

describe('tekOrnekAl — kilit (süreç ömrüne bağlı işletim sistemi kilidi)', () => {
  it('host.kilit 0600 düz dosya, host.pid 0600; bırakınca pid silinir, kilit dosyası kalır ve yeniden alınabilir', async () => {
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    expect((await lstat(kilitYolu)).isFile()).toBe(true);
    expect((await stat(kilitYolu)).mode & 0o777).toBe(0o600);
    // host.pid yalnız canlı soket denetiminden sonra yazılır (3. tur, main.ts:110).
    await expect(stat(pidYolu)).rejects.toMatchObject({ code: 'ENOENT' });
    await kilit.soketAc(soketYolu, dinleyen(soketYolu));
    expect(await readFile(pidYolu, 'utf8')).toBe(`${process.pid}\n`);
    expect((await stat(pidYolu)).mode & 0o777).toBe(0o600);
    await kilit.birak();
    await expect(stat(pidYolu)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await stat(kilitYolu)).isFile()).toBe(true);
    await (await tekOrnekAl({ kilitYolu, pidYolu })).birak();
  });

  it('canlı sahipte ikinci örnek (aynı süreç) 75 ile reddedilir, pid’e dokunulmaz', async () => {
    const ilk = await tekOrnekAl({ kilitYolu, pidYolu });
    const ikinci = tekOrnekAl({ kilitYolu, pidYolu: join(dizin, 'ikinci.pid'), kilitButcesiMs: 100 });
    await expect(ikinci).rejects.toBeInstanceOf(BaskaHostCanliHatasi);
    await expect(ikinci).rejects.toMatchObject({ cikisKodu: CIKIS_BASKA_HOST });
    await expect(stat(join(dizin, 'ikinci.pid'))).rejects.toMatchObject({ code: 'ENOENT' });
    // Reddedilen girişim ilkinin kilidini düşürmemiş olmalı.
    expect(() => surecKilidiAl(kilitYolu)).toThrow(BaskaHostCanliHatasi);
    await ilk.birak();
  });

  it('başka süreç tutarken reddedilir; o süreç SIGKILL ile ölünce kilit ps/tahmin olmadan devralınır', async () => {
    await (await tekOrnekAl({ kilitYolu, pidYolu })).birak(); // dosya 0600 oluşsun
    const cocuk = await kilitTutanSurec(kilitYolu);
    await expect(tekOrnekAl({ kilitYolu, pidYolu, kilitButcesiMs: 100 })).rejects.toBeInstanceOf(BaskaHostCanliHatasi);
    await oldur(cocuk);
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    await kilit.birak();
  });

  // Bulgu tekOrnek.ts:119/:116 — bayat kilit kurtarması (rename/link) eşzamanlı açılışta iki sahip
  // üretebiliyordu. Artık kurtarma yok: ölen sahibin kilidini çekirdek bırakır, tam biri kazanır.
  it('sahibi SIGKILL ile ölmüş kilit üstünde eşzamanlı 4 girişimden her turda tam biri kazanır', async () => {
    await (await tekOrnekAl({ kilitYolu, pidYolu })).birak();
    for (let tur = 0; tur < 5; tur++) {
      await oldur(await kilitTutanSurec(kilitYolu));
      const sonuclar = await Promise.allSettled(
        [0, 1, 2, 3].map((n) => tekOrnekAl({ kilitYolu, pidYolu: join(dizin, `p${n}`), kilitButcesiMs: 300 })),
      );
      const kazananlar = sonuclar.filter((s) => s.status === 'fulfilled');
      expect(kazananlar, `tur ${tur}`).toHaveLength(1);
      for (const s of sonuclar) {
        if (s.status === 'rejected') expect(s.reason).toBeInstanceOf(BaskaHostCanliHatasi);
        else await s.value.birak();
      }
    }
  }, 30_000);

  it('kilit yolunda sembolik bağ ya da dizin reddedilir (BaskaHost değil)', async () => {
    const hedef = join(dizin, 'hedef');
    await writeFile(hedef, '');
    await symlink(hedef, kilitYolu);
    await expect(tekOrnekAl({ kilitYolu, pidYolu })).rejects.toThrow(/düz dosya/);
    await expect(tekOrnekAl({ kilitYolu: dizin, pidYolu })).rejects.toThrow(/düz dosya/);
  });

  it('gevşek izinli var olan kilit dosyası 0600’e çekilir', async () => {
    await writeFile(kilitYolu, '', { mode: 0o644 });
    await chmod(kilitYolu, 0o644);
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    expect((await stat(kilitYolu)).mode & 0o777).toBe(0o600);
    await kilit.birak();
  });
});

describe('tekOrnekAl — soket (kilit altında)', () => {
  it('bayat soket silinir ve bind edilir', async () => {
    await bayatSoketUret(soketYolu);
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    await kilit.soketAc(soketYolu, dinleyen(soketYolu));
    expect(await soketYokla(soketYolu)).toBe('canli');
    await kilit.birak();
  });

  it('soket yolundaki normal dosyayı silmez', async () => {
    await writeFile(soketYolu, 'veri');
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    await expect(kilit.soketAc(soketYolu, dinleyen(soketYolu))).rejects.toThrow();
    expect(await readFile(soketYolu, 'utf8')).toBe('veri');
    await kilit.birak();
  });

  it('kilitsiz canlı soket varsa 75 ile reddeder', async () => {
    await dinleyen(soketYolu)();
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    await expect(kilit.soketAc(soketYolu, async () => undefined)).rejects.toBeInstanceOf(BaskaHostCanliHatasi);
    await kilit.birak();
    expect(await soketYokla(soketYolu)).toBe('canli');
  });

  it('birak, aynı yola sonradan bağlanmış (dev/ino farklı) yeni host soketini silmez', async () => {
    const kilit = await tekOrnekAl({ kilitYolu, pidYolu });
    await kilit.soketAc(soketYolu, dinleyen(soketYolu));
    // Eski sunucu kapanır (Node soketi siler), yeni host aynı yola bağlanır.
    const eski = sunucular.pop();
    await new Promise<void>((coz) => eski?.close(() => coz()));
    await dinleyen(soketYolu)();
    await kilit.birak();
    expect(await soketYokla(soketYolu)).toBe('canli');
  });
});

// --- Gerçek eşzamanlılık: iki host süreci aynı anda ---

const KOK = fileURLToPath(new URL('..', import.meta.url));
const ANA = join(KOK, 'src', 'main.ts');
const KANCA = join(KOK, 'test', 'yardimci', 'ts-kanca.mjs');

interface Sonuc {
  tur: 'kazandi' | 'cikti';
  kod: number | null;
  cocuk: ChildProcess;
  hata: string;
}

function hostSureci(veri: string): Promise<Sonuc> {
  const cocuk = fork(ANA, ['--veri-dizini', veri], {
    execArgv: [
      '--experimental-transform-types',
      '--disable-warning=ExperimentalWarning',
      '--conditions=@ofis/kaynak',
      '--import',
      KANCA,
    ],
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  return new Promise((coz) => {
    let hata = '';
    cocuk.stderr?.on('data', (v: Buffer) => {
      hata += v.toString();
      if (hata.includes('Host hazır')) coz({ tur: 'kazandi', kod: null, cocuk, hata });
    });
    cocuk.once('exit', (kod) => coz({ tur: 'cikti', kod, cocuk, hata }));
  });
}

function bitir(cocuk: ChildProcess): Promise<number | null> {
  if (cocuk.exitCode !== null) return Promise.resolve(cocuk.exitCode);
  return new Promise((coz) => {
    cocuk.once('exit', (kod) => coz(kod));
    cocuk.kill('SIGTERM');
  });
}

describe('tek örnek — gerçek eşzamanlı süreçler', () => {
  // ~50 TS dönüşümlü host başlatması: paralel yükte 173 sn ölçüldü (eski sınır 180 sn); tur sayısı korunur.
  it('20 turda aynı anda başlayan iki host’tan tam biri kazanır (bayat kilit/soket turları dahil)', async () => {
    const veri = join(dizin, 'v');
    for (let tur = 0; tur < 20; tur++) {
      if (tur % 2 === 1) {
        // Önceki host SIGKILL ile ölür: bayat soket, host.pid, host.token ve kilit dosyası kalır.
        const olu = await hostSureci(veri);
        expect(olu.tur, `tur ${tur} hazırlık`).toBe('kazandi');
        await oldur(olu.cocuk);
      }
      const sonuclar = await Promise.all([hostSureci(veri), hostSureci(veri)]);
      const kazananlar = sonuclar.filter((s) => s.tur === 'kazandi');
      const kaybedenler = sonuclar.filter((s) => s.tur === 'cikti');
      expect(kazananlar, `tur ${tur} ${JSON.stringify(sonuclar.map((s) => [s.kod, s.hata]))}`).toHaveLength(1);
      expect(kaybedenler.map((s) => s.kod), `tur ${tur}`).toEqual([CIKIS_BASKA_HOST]);
      // Kaybeden kazananın soketini silmemiş olmalı.
      expect(await soketYokla(join(veri, 'host.sock'))).toBe('canli');
      for (const s of sonuclar) expect(await bitir(s.cocuk)).toBe(s.tur === 'kazandi' ? 0 : CIKIS_BASKA_HOST);
      for (const ad of ['host.sock', 'host.pid', 'host.token']) {
        await expect(stat(join(veri, ad)), `tur ${tur} ${ad}`).rejects.toMatchObject({ code: 'ENOENT' });
      }
      // Kilit dosyası kalır ama kimse tutmaz.
      surecKilidiAl(join(veri, 'host.kilit')).birak();
    }
  }, 600_000);
});

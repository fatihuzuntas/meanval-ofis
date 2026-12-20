// Yönetici açılışı (iş 7): 0600 soket, açılışta kök yardımcı çağrısı yok, ~/.local/bin sarıcısı (geçici HOME),
// gömülü terminal ortamından yönetici soketinin bulunması.
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PAKETLI_ISTEMCI, SARICI_IMZASI, sariciIcerigi, sariciYaz, yoneticiAcilisKur, type YoneticiAcilisKurulumu,
} from '../../src/baslat/yonetici.js';
import { terminalOrtami } from '../../src/terminal/pty.js';
import { soketYoluBul } from '../../src/yonetici/istemci.js';
import { yoneticiSoketYolu, type YardimciExecFile } from '../../src/yonetici/index.js';

const calistir = promisify(execFile);

let kok: string;
let ev: string;
let soketDizini: string;
let paket: string;
let kapatilacak: Array<() => Promise<void>>;

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'yb-'));
  ev = join(kok, 'ev');
  soketDizini = join(kok, 's');
  paket = join(kok, 'paket');
  await mkdir(ev, { recursive: true });
  await mkdir(paket, { recursive: true });
  kapatilacak = [];
});

afterEach(async () => {
  for (const k of kapatilacak.splice(0)) await k();
  await rm(kok, { recursive: true, force: true });
});

function kurulum(ek: Partial<YoneticiAcilisKurulumu> = {}, execFn?: YardimciExecFile): {
  k: YoneticiAcilisKurulumu; satirlar: string[];
} {
  const satirlar: string[] = [];
  const k: YoneticiAcilisKurulumu = {
    yollar: { soketDizini, gelistirme: false },
    kayitModu: { acik: false },
    tokenDogrula: () => null,
    terminalListe: () => ({ oturumlar: [] }),
    log: (s) => satirlar.push(s),
    dikis: { ev, paketDizini: paket, node: '/usr/bin/true', ...(execFn === undefined ? {} : { execFile: execFn }) },
    ...ek,
  };
  return { k, satirlar };
}

const saricYolu = (): string => join(ev, '.local', 'bin', 'ofis-yonetici');

describe('yönetici açılışı', () => {
  it('soketi 0600 dinler, açılışta kök yardımcıyı (sudo) çağırmaz, kapanışta bırakır', async () => {
    const execFn = vi.fn<YardimciExecFile>();
    const { k } = kurulum({}, execFn);
    const a = yoneticiAcilisKur(k);
    kapatilacak.push(() => a.kapat());
    expect(a.mobil.yonetici).toBeDefined();
    await a.baslat();
    const bilgi = await lstat(yoneticiSoketYolu(soketDizini));
    expect(bilgi.isSocket()).toBe(true);
    expect(bilgi.mode & 0o777).toBe(0o600);
    expect(execFn).not.toHaveBeenCalled();
    await a.kapat();
  });

  it('soket yolu sınırı aşılırsa yönetici kapalı kalır, açılış fırlatmaz', async () => {
    const { k, satirlar } = kurulum({ yollar: { soketDizini: join(kok, 'u'.repeat(120)), gelistirme: false } });
    const a = yoneticiAcilisKur(k);
    expect(a.katman).toBeNull();
    expect(a.mobil).toEqual({});
    await a.baslat();
    expect(satirlar.some((s) => s.includes('kapalı'))).toBe(true);
  });

  it('üretimde paketli istemci varsa sarıcıyı 0755 yazar ve çalışır', async () => {
    await writeFile(join(paket, PAKETLI_ISTEMCI), '');
    const { k } = kurulum();
    const a = yoneticiAcilisKur(k);
    kapatilacak.push(() => a.kapat());
    await a.baslat();
    const icerik = await readFile(saricYolu(), 'utf8');
    expect(icerik.split('\n').slice(0, 3).some((s) => s.startsWith(SARICI_IMZASI))).toBe(true);
    expect(icerik).toContain(`OFIS_YONETICI_SOCK='${yoneticiSoketYolu(soketDizini)}'`);
    expect((await stat(saricYolu())).mode & 0o777).toBe(0o755);
    // Node yerine /usr/bin/true: sarıcı sözdizimi geçerli, exec başarıyla döner.
    await expect(calistir(saricYolu(), ['id -u'])).resolves.toBeDefined();
  });

  it('geliştirme kipinde ve paketli istemci yokken sarıcı yazılmaz', async () => {
    await writeFile(join(paket, PAKETLI_ISTEMCI), '');
    const gelistirme = yoneticiAcilisKur(kurulum({ yollar: { soketDizini, gelistirme: true } }).k);
    kapatilacak.push(() => gelistirme.kapat());
    await gelistirme.baslat();
    await gelistirme.kapat();
    await rm(join(paket, PAKETLI_ISTEMCI));
    const paketsiz = yoneticiAcilisKur(kurulum().k);
    kapatilacak.push(() => paketsiz.kapat());
    await paketsiz.baslat();
    await expect(lstat(saricYolu())).rejects.toThrow();
  });
});

describe('sarıcı yazımı', () => {
  const girdi = (): Parameters<typeof sariciYaz>[0] => ({
    ev, soketYolu: join(kok, "o'nun soketi", 'yonetici.sock'), node: '/usr/local/bin/node', istemci: join(paket, PAKETLI_ISTEMCI),
  });

  it('imzasız kullanıcı dosyasının ve bağın üzerine yazmaz', async () => {
    await mkdir(join(ev, '.local', 'bin'), { recursive: true });
    await writeFile(saricYolu(), '#!/bin/sh\necho benim\n');
    expect(await sariciYaz(girdi())).toBe('kullanici_dosyasi');
    expect(await readFile(saricYolu(), 'utf8')).toBe('#!/bin/sh\necho benim\n');
    await rm(saricYolu());
    await symlink('/usr/bin/true', saricYolu());
    expect(await sariciYaz(girdi())).toBe('kullanici_dosyasi');
    expect((await lstat(saricYolu())).isSymbolicLink()).toBe(true);
  });

  it('imzalı eski sarıcıyı günceller, aynıysa dokunmaz; tek tırnak güvenle alıntılanır', async () => {
    await mkdir(join(ev, '.local', 'bin'), { recursive: true });
    await writeFile(saricYolu(), `#!/bin/sh\n${SARICI_IMZASI}\nexec eski\n`);
    await chmod(saricYolu(), 0o700);
    expect(await sariciYaz(girdi())).toBe('yazildi');
    expect(await readFile(saricYolu(), 'utf8')).toBe(sariciIcerigi(girdi()));
    expect((await stat(saricYolu())).mode & 0o777).toBe(0o755);
    expect(await sariciYaz(girdi())).toBe('ayni');
    expect(sariciIcerigi(girdi())).toContain(`'${kok}/o'\\''nun soketi/yonetici.sock'`);
  });
});

describe('gömülü terminal', () => {
  it('terminal ortamındaki kanca soketinden istemci yönetici soketini çözer', () => {
    const hostSoketi = join(soketDizini, 'host.sock');
    const ortam = terminalOrtami({ PATH: '/usr/bin' }, {
      kanca: { OFIS_SOCK: hostSoketi, OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: 'x' },
    });
    expect(soketYoluBul(ortam)).toBe(yoneticiSoketYolu(soketDizini));
  });
});

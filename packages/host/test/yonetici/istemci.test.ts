import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SatirCozucu, satirYap } from '../../src/ipc/cerceve.js';
import { argumanlariAyristir, soketYoluBul, yoneticiIstemcisi } from '../../src/yonetici/istemci.js';

let dizin: string;
let sunucu: Server | null = null;
let gelenler: unknown[];
let acikSoketler: Socket[];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'yi-'));
  gelenler = [];
  acikSoketler = [];
});

afterEach(async () => {
  for (const s of acikSoketler) s.destroy();
  await new Promise<void>((coz) => (sunucu === null ? coz() : sunucu.close(() => coz())));
  sunucu = null;
  await rm(dizin, { recursive: true, force: true });
});

/** Sahte host: isteği kaydeder; `yanit` verilirse yazar, yoksa bağlantıyı açık tutar. */
async function sahteHost(yanit?: Record<string, unknown>): Promise<string> {
  const yol = join(dizin, 'yonetici.sock');
  sunucu = createServer((soket) => {
    acikSoketler.push(soket);
    const cozucu = new SatirCozucu();
    soket.on('data', (p: Buffer) => {
      for (const satir of cozucu.ekle(p)) {
        gelenler.push(JSON.parse(satir));
        if (yanit !== undefined) soket.end(satirYap(yanit));
      }
    });
    soket.on('error', () => undefined);
  });
  await new Promise<void>((coz) => sunucu?.listen(yol, coz));
  return yol;
}

function calistir(argv: string[], env: NodeJS.ProcessEnv, iptal?: AbortSignal) {
  const cikti = { stdout: '', stderr: '' };
  const sonuc = yoneticiIstemcisi({
    argv,
    env,
    cwd: '/is/dizini',
    stdout: (m) => (cikti.stdout += m),
    stderr: (m) => (cikti.stderr += m),
    ...(iptal === undefined ? {} : { iptal }),
  });
  return { cikti, sonuc };
}

describe('ofis-yonetici istemcisi', () => {
  it('onayda çıktıyı yazar ve komutun çıkış koduyla döner', async () => {
    const yol = await sahteHost({ durum: 'tamam', cikisKodu: 3, cikti: 'merhaba\n' });
    const { cikti, sonuc } = calistir(['echo merhaba'], { OFIS_YONETICI_SOCK: yol });
    expect(await sonuc).toBe(3);
    expect(cikti.stdout).toBe('merhaba\n');
    expect(cikti.stderr).toContain('timeout: 600000');
    expect(gelenler).toEqual([{ komut: 'echo merhaba', cwd: '/is/dizini', sureSn: 120 }]);
  });

  it('tamamda çıkış kodu yoksa 0 döner', async () => {
    const yol = await sahteHost({ durum: 'tamam', cikti: 'x' });
    expect(await calistir(['x'], { OFIS_YONETICI_SOCK: yol }).sonuc).toBe(0);
  });

  it('hata durumunda çıktı ve çıkış kodu (yoksa 1) iletilir', async () => {
    const yol = await sahteHost({ durum: 'hata', cikti: 'bozuk' });
    const { cikti, sonuc } = calistir(['x'], { OFIS_YONETICI_SOCK: yol });
    expect(await sonuc).toBe(1);
    expect(cikti.stdout).toBe('bozuk');
  });

  it.each([
    [{ durum: 'reddedildi', kod: 'reddedildi' }, 'reddedildi'],
    [{ durum: 'suresi_doldu', kod: 'suresi_doldu' }, 'süresi doldu'],
    [{ durum: 'red', kod: 'kayit_modu' }, 'Kayıt modu'],
    [{ durum: 'red', kod: 'yonetici_mesgul' }, 'başka bir'],
    [{ durum: 'red', kod: 'yonetici_sinir' }, 'sınırına'],
  ])('ret yanıtı %j için 77 ve Türkçe neden', async (yanit, parca) => {
    const yol = await sahteHost(yanit);
    const { cikti, sonuc } = calistir(['x'], { OFIS_YONETICI_SOCK: yol });
    expect(await sonuc).toBe(77);
    expect(cikti.stdout).toBe('');
    expect(cikti.stderr).toContain(parca);
  });

  it('soket yoksa 75 ve anlaşılır hata', async () => {
    const { cikti, sonuc } = calistir(['x'], { OFIS_YONETICI_SOCK: join(dizin, 'yok.sock') });
    expect(await sonuc).toBe(75);
    expect(cikti.stderr).toContain('host');
    expect(cikti.stderr).toContain('kapalı');
  });

  it('soket yolu bulunamazsa 75', async () => {
    expect(await calistir(['x'], {}).sonuc).toBe(75);
  });

  it('token ve termId ortamdan iletilir', async () => {
    const yol = await sahteHost({ durum: 'tamam', cikisKodu: 0 });
    await calistir(['x'], { OFIS_YONETICI_SOCK: yol, OFIS_KANCA_TOKEN: 'tk', OFIS_TERM_ID: 'T1' }).sonuc;
    expect(gelenler[0]).toMatchObject({ token: 'tk', termId: 'T1' });
  });

  it('soket yolu kanca soketinin dizininden türetilir', async () => {
    const yol = await sahteHost({ durum: 'tamam', cikisKodu: 0 });
    expect(soketYoluBul({ OFIS_SOCK: join(dizin, 'host.sock') })).toBe(yol);
    expect(await calistir(['x'], { OFIS_SOCK: join(dizin, 'host.sock') }).sonuc).toBe(0);
  });

  it('iptal sinyalinde soketi kapatır ve 130 döner', async () => {
    const yol = await sahteHost();
    const denetci = new AbortController();
    const { sonuc } = calistir(['x'], { OFIS_YONETICI_SOCK: yol }, denetci.signal);
    await new Promise((coz) => setTimeout(coz, 100));
    denetci.abort();
    expect(await sonuc).toBe(130);
    await new Promise((coz) => setTimeout(coz, 50));
    expect(acikSoketler.every((s) => s.destroyed)).toBe(true);
  });

  it('host yanıtsız kapanırsa 75', async () => {
    const yol = join(dizin, 'yonetici.sock');
    sunucu = createServer((s) => s.destroy());
    await new Promise<void>((coz) => sunucu?.listen(yol, coz));
    expect(await calistir(['x'], { OFIS_YONETICI_SOCK: yol }).sonuc).toBe(75);
  });
});

describe('argüman ayrıştırma', () => {
  it('varsayılanlar: cwd ve 120 sn', () => {
    expect(argumanlariAyristir(['ls'], '/a')).toEqual({ tamam: true, girdi: { komut: 'ls', cwd: '/a', sureSn: 120 } });
  });

  it('--sure ve --cwd (ayrık ve = biçimli)', () => {
    expect(argumanlariAyristir(['--sure', '30', '--cwd', '/b', 'ls'], '/a')).toEqual({
      tamam: true,
      girdi: { komut: 'ls', cwd: '/b', sureSn: 30 },
    });
    expect(argumanlariAyristir(['--sure=900', '--cwd=rel', 'ls'], '/a')).toEqual({
      tamam: true,
      girdi: { komut: 'ls', cwd: '/a/rel', sureSn: 900 },
    });
  });

  it('birden çok argüman boşlukla birleşir ve uyarı verir', () => {
    const s = argumanlariAyristir(['ls', '-la'], '/a');
    expect(s).toMatchObject({ tamam: true, girdi: { komut: 'ls -la' } });
    expect(s.tamam && s.uyari).toBeTruthy();
  });

  it('-- sonrası seçenek gibi görünenler komuttur', () => {
    expect(argumanlariAyristir(['--', '--sure', '5'], '/a')).toMatchObject({ tamam: true, girdi: { komut: '--sure 5' } });
  });

  it.each([[['--sure', '0', 'x']], [['--sure', '901', 'x']], [['--sure', 'a', 'x']], [['--sure']], [[]], [['  ']]])(
    'geçersiz girdi %j reddedilir',
    (argv) => {
      expect(argumanlariAyristir(argv, '/a').tamam).toBe(false);
    },
  );

  it('geçersiz kullanımda 64 döner', async () => {
    const { cikti, sonuc } = calistir([], { OFIS_YONETICI_SOCK: join(dizin, 'x.sock') });
    expect(await sonuc).toBe(64);
    expect(cikti.stderr).toContain('Kullanım');
  });
});

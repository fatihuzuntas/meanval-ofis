import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { BellekAnahtarSaglayici, KeychainAnahtarSaglayici } from '../../src/kisisel/anahtar.js';

describe('Keychain kasa anahtarı', () => {
  it.each([
    { gelistirme: false, servis: 'ofis.kasa' },
    { gelistirme: true, servis: 'ofis.dev.kasa' },
  ])('$servis yazımında anahtarı yalnız stdin üzerinden gönderir', ({ gelistirme, servis }) => {
    const anahtar = Buffer.alloc(32, 0xfb);
    const deger = anahtar.toString('base64url');
    const cagrilar: { dosya: string; argv: readonly string[]; stdin: unknown }[] = [];
    let kayit = '';
    const saglayici = new KeychainAnahtarSaglayici({
      gelistirme,
      spawn(dosya, argv, { input }) {
        cagrilar.push({ dosya, argv, stdin: input });
        if (typeof input === 'string') {
          kayit = input.trim().split(' ').at(-1) ?? '';
          return { status: 0, stdout: '' };
        }
        return { status: kayit ? 0 : 44, stdout: `${kayit}\n` };
      },
    });

    expect(saglayici.oku()).toBeNull();
    saglayici.yaz(anahtar);
    expect(saglayici.oku()).toEqual(anahtar);
    expect(cagrilar).toEqual([
      { dosya: '/usr/bin/security', argv: ['find-generic-password', '-s', servis, '-a', 'ofis', '-w'], stdin: undefined },
      { dosya: '/usr/bin/security', argv: ['-i'], stdin: `add-generic-password -U -s ${servis} -a ofis -w ${deger}\n` },
      { dosya: '/usr/bin/security', argv: ['find-generic-password', '-s', servis, '-a', 'ofis', '-w'], stdin: undefined },
      { dosya: '/usr/bin/security', argv: ['find-generic-password', '-s', servis, '-a', 'ofis', '-w'], stdin: undefined },
    ]);
    for (const { dosya, argv } of cagrilar) expect(JSON.stringify([dosya, argv])).not.toContain(deger);
  });

  it('erişim hatasını anahtar yokluğu olarak yorumlamaz', () => {
    const saglayici = new KeychainAnahtarSaglayici({ spawn: () => ({ status: 1, stdout: '' }) });
    expect(() => saglayici.oku()).toThrow('Kasa anahtarı Keychain’den okunamadı');
  });

  it('hatalı anahtarı ve doğrulanmamış yazımı reddeder', () => {
    const bozuk = new KeychainAnahtarSaglayici({ spawn: () => ({ status: 0, stdout: 'bozuk' }) });
    expect(() => bozuk.oku()).toThrow('Keychain kasa anahtarı geçersiz');
    const kayitYok = new KeychainAnahtarSaglayici({
      spawn: (_dosya, argv) => ({ status: argv[0] === '-i' ? 0 : 44, stdout: '' }),
    });
    expect(() => kayitYok.yaz(Buffer.alloc(32))).toThrow('Keychain kasa anahtarı doğrulanamadı');
  });

  it('alt süreç hatasının içeriğini dışarı çıkarmaz', () => {
    const saglayici = new KeychainAnahtarSaglayici({
      spawn: () => { throw new Error('SIZMAMASI-GEREKEN-ALT-SUREC-CIKTISI'); },
    });
    expect(() => saglayici.yaz(Buffer.alloc(32))).toThrow(/^Keychain komutu çalıştırılamadı$/);
  });

  it('test servisini ayrılmış ad alanıyla sınırlar', () => {
    const spawn = vi.fn();
    for (const testServisi of ['ofis.kasa', 'ofis.dev.kasa', 'ofis.dev.test.a\nhelp', 'ofis.dev.test.']) {
      expect(() => new KeychainAnahtarSaglayici({ testServisi, spawn })).toThrow('Geçersiz Keychain test servisi');
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform !== 'darwin' || process.env.OFIS_KEYCHAIN_TESTI !== '1')(
    'gerçek Keychain’de geçici test servisine yazar, okur ve siler',
    () => {
      const servis = `ofis.dev.test.${randomUUID()}`;
      const saglayici = new KeychainAnahtarSaglayici({ testServisi: servis });
      const anahtar = randomBytes(32);
      try {
        expect(saglayici.oku()).toBeNull();
        saglayici.yaz(anahtar);
        expect(saglayici.oku()?.equals(anahtar)).toBe(true);
      } finally {
        const sonuc = spawnSync('/usr/bin/security', ['delete-generic-password', '-s', servis, '-a', 'ofis'], {
          stdio: 'ignore', timeout: 5000, killSignal: 'SIGKILL',
        });
        anahtar.fill(0);
        expect(sonuc.error).toBeUndefined();
        expect([0, 44]).toContain(sonuc.status);
      }
      expect(saglayici.oku()).toBeNull();
    },
    30_000,
  );
});

it('bellek sağlayıcısı yazdığı ve okuduğu anahtarı kopyalar', () => {
  const saglayici = new BellekAnahtarSaglayici();
  const anahtar = Buffer.alloc(32, 17);
  saglayici.yaz(anahtar);
  anahtar.fill(0);
  saglayici.oku()?.fill(0);
  expect(saglayici.oku()).toEqual(Buffer.alloc(32, 17));
});

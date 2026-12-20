import { describe, expect, it } from 'vitest';
import {
  b64d, b64dUzunluk, b64e, b64Uzunlugu, baytBirlestir, baytEsitMi, bitisHesapla, geriCekilmeMs, kanonik,
  kimlikUret, Kimlik22Semasi, KIMLIK22_DESENI, OfisIdSemasi, ProtokolHatasi, ROLE_HATA_HTTP_DURUMU,
  ROLE_HATA_KODLARI, SAAT_KAYMASI_MS, TTL_SINIF_EN_COK_MS, utf8, utf8Coz, YON_TTL_EN_COK_MS, yukSuresiDenetle, zamanDenetle, zarfBitisi,
} from '../src/index.js';

describe('base64url', () => {
  it('Node base64url ile aynı çıktıyı üretir ve geri çözer', () => {
    for (let n = 0; n < 70; n++) {
      const baytlar = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
      const kod = b64e(baytlar);
      expect(kod).toBe(Buffer.from(baytlar).toString('base64url'));
      expect(kod.length).toBe(b64Uzunlugu(n));
      expect([...b64d(kod)]).toEqual([...baytlar]);
    }
  });

  it('dolgu, yabancı karakter, kanonik olmayan son bit ve geçersiz uzunluğu reddeder', () => {
    // 'AB': son 4 bit sıfır değil.
    for (const kotu of ['AA==', 'A+B/', 'AB C', 'A', 'AB$', 'AB']) expect(() => b64d(kotu), kotu).toThrow();
    expect([...b64d('AA')]).toEqual([0]);
    expect(() => b64dUzunluk('AAAA', 2)).toThrow();
  });

  it('utf8 ve birleştirme yardımcıları', () => {
    expect(utf8Coz(utf8('Çağrı ışık'))).toBe('Çağrı ışık');
    expect([...baytBirlestir(new Uint8Array([1]), new Uint8Array([2, 3]))]).toEqual([1, 2, 3]);
    expect(baytEsitMi(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(baytEsitMi(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(baytEsitMi(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
  });
});

describe('kanonik JSON', () => {
  it('anahtarları UTF-16 sırasında, boşluksuz yazar; undefined alanı atlar', () => {
    expect(kanonik({ b: 1, a: [true, null, 'x'], c: undefined, Z: { y: 2, x: 'ş' } })).toBe(
      '{"Z":{"x":"ş","y":2},"a":[true,null,"x"],"b":1}',
    );
    expect(kanonik({ '\u{1F600}': 1, '￿': 2 })).toBe('{"\u{1F600}":1,"￿":2}');
    expect(kanonik('a"b\n')).toBe('"a\\"b\\n"');
  });

  it('güvenli olmayan sayı, kesirli sayı ve döngüyü reddeder', () => {
    expect(() => kanonik({ a: 1.5 })).toThrow();
    expect(() => kanonik({ a: 2 ** 53 })).toThrow();
    expect(() => kanonik({ a: Number.NaN })).toThrow();
    const dongu: Record<string, unknown> = {};
    dongu['d'] = dongu;
    expect(() => kanonik(dongu)).toThrow();
    expect(() => kanonik(new Date(0))).toThrow();
  });
});

describe('kimlikler', () => {
  it('kimlikUret 22 karakter ve benzersiz', () => {
    const kume = new Set(Array.from({ length: 50 }, () => kimlikUret()));
    expect(kume.size).toBe(50);
    for (const k of kume) expect(KIMLIK22_DESENI.test(k)).toBe(true);
    expect(Kimlik22Semasi.safeParse('mac').success).toBe(false);
  });

  it('OfisId deseni', () => {
    expect(OfisIdSemasi.safeParse('selvi.web_1').success).toBe(true);
    for (const k of ['', '-a', '.a', 'a b', 'a'.repeat(65)]) expect(OfisIdSemasi.safeParse(k).success, k).toBe(false);
  });
});

describe('TTL ve zaman penceresi', () => {
  const simdi = 1_800_000_000_000;
  it('geçerli pencereyi kabul eder', () => {
    expect(() => zamanDenetle({ yon: 'tm', zaman: simdi, bitis: zarfBitisi('tm', simdi) }, simdi)).not.toThrow();
    expect(() => zamanDenetle({ yon: 'mt', zaman: simdi, bitis: zarfBitisi('mt', simdi) }, simdi)).not.toThrow();
  });

  const kod = (f: () => void) => {
    try {
      f();
    } catch (e) {
      return e instanceof ProtokolHatasi ? e.kod : 'baska';
    }
    return 'yok';
  };

  it('ileri saat, süresi dolmuş ve yön TTL aşımını reddeder', () => {
    expect(kod(() => zamanDenetle({ yon: 'tm', zaman: simdi + SAAT_KAYMASI_MS + 1, bitis: simdi + 10 * 60_000 }, simdi))).toBe('zaman_disi');
    expect(kod(() => zamanDenetle({ yon: 'tm', zaman: simdi - 1000, bitis: simdi }, simdi))).toBe('zaman_disi');
    expect(kod(() => zamanDenetle({ yon: 'tm', zaman: simdi, bitis: simdi + YON_TTL_EN_COK_MS.tm + 1 }, simdi))).toBe('ttl_asimi');
    expect(kod(() => zamanDenetle({ yon: 'mt', zaman: simdi, bitis: simdi + YON_TTL_EN_COK_MS.mt + 1 }, simdi))).toBe('ttl_asimi');
  });

  it('yük sınıfı süresi zamandan itibaren; is için yapılandırılmış sınır', () => {
    expect(kod(() => yukSuresiDenetle('anlik', simdi, simdi + TTL_SINIF_EN_COK_MS.anlik - 1))).toBe('yok');
    expect(kod(() => yukSuresiDenetle('anlik', simdi, simdi + TTL_SINIF_EN_COK_MS.anlik))).toBe('zaman_disi');
    expect(kod(() => yukSuresiDenetle('is', simdi, simdi + 73 * 3_600_000, { is: 72 * 3_600_000 }))).toBe('zaman_disi');
    expect(kod(() => yukSuresiDenetle('is', simdi, simdi + 73 * 3_600_000))).toBe('yok');
  });

  it('is varsayılanı 72 saat, sınıf üst sınırı aşılmaz; zarf bitişi yönde tek tip', () => {
    expect(bitisHesapla('is', 0)).toBe(72 * 3_600_000);
    expect(bitisHesapla('is', 0, 500)).toBe(TTL_SINIF_EN_COK_MS.is);
    expect(bitisHesapla('anlik', 0)).toBe(600_000);
    expect(zarfBitisi('tm', 0)).toBe(72 * 3_600_000);
    expect(zarfBitisi('tm', 0, 24)).toBe(24 * 3_600_000);
    expect(zarfBitisi('mt', 0)).toBe(TTL_SINIF_EN_COK_MS.durum);
  });
});

describe('hata kodları ve geri çekilme', () => {
  it('her röle hata kodunun HTTP durumu var', () => {
    expect(Object.keys(ROLE_HATA_HTTP_DURUMU).sort()).toEqual([...ROLE_HATA_KODLARI].sort());
  });

  it('geri çekilme 1,2,4…60 sn ±%20', () => {
    expect(geriCekilmeMs(0, 0.5)).toBe(1000);
    expect(geriCekilmeMs(1, 0.5)).toBe(2000);
    expect(geriCekilmeMs(5, 0.5)).toBe(32_000);
    expect(geriCekilmeMs(6, 0.5)).toBe(60_000);
    expect(geriCekilmeMs(20, 0.5)).toBe(60_000);
    expect(geriCekilmeMs(0, 0)).toBe(800);
    expect(geriCekilmeMs(6, 0.999999)).toBeLessThanOrEqual(72_000);
  });
});

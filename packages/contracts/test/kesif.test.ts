import { describe, expect, it } from 'vitest';
import {
  AlanAdiSemasi, KESIF_METOTLARI, KESIF_SEMALARI, KISISEL_METOTLAR, KesifAlaniSemasi, KesifListeSonucuSemasi, MetodSemasi,
  OlaySemasi,
} from '../src/index.js';

const SICIL = {
  durum: 'tamam', kaynak: 'rdap', bitis: '2026-12-18T10:00:00Z', bitisGun: '2026-12-18', kalanGun: 24,
  kayitSirketi: 'Örnek Kayıt', dogrulamaAt: 1, sonDenemeAt: 1, hata: null, bayat: false,
};
const ALAN = {
  alan: 'atlas.com', kaynaklar: ['elle'], elle: true, kurumIdler: [], sicil: SICIL, uyari: 'yaklasiyor',
  ns: [], mx: [], adresler: [], kayitBitisGun: null, kayitFarkiGun: null,
};

describe('keşif sözleşmeleri', () => {
  it('kesif.* metotları kayıtlı, kişisel sayılmaz; olay türü tanınır', () => {
    for (const m of KESIF_METOTLARI) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(false);
    }
    expect(OlaySemasi.safeParse({ type: 'kesif.guncellendi', ts: 1, alanSayisi: 1, uyariSayisi: 0, hataSayisi: 0 }).success).toBe(true);
  });

  it.each([
    ['atlas.com', true], ['www.ornek.com.tr', true], ['xn--rnek-zra.com', true],
    ['Ornek.com', false], ['ornek.com.', false], ['ornek', false], ['-ornek.com', false], ['https://ornek.com', false],
  ])('AlanAdiSemasi %s → %s', (ad, gecer) => {
    expect(AlanAdiSemasi.safeParse(ad).success).toBe(gecer);
  });

  it('alan satırı en az bir kaynak ister, fazladan alanı reddeder', () => {
    expect(KesifAlaniSemasi.safeParse(ALAN).success).toBe(true);
    expect(KesifAlaniSemasi.safeParse({ ...ALAN, kaynaklar: [] }).success).toBe(false);
    expect(KesifAlaniSemasi.safeParse({ ...ALAN, ek: 1 }).success).toBe(false);
    expect(KesifAlaniSemasi.safeParse({ ...ALAN, sicil: { ...SICIL, bitisGun: '2026-02-30' } }).success).toBe(false);
  });

  it('liste ve parametre şemaları', () => {
    const liste = {
      gizli: false, observedAt: null, taraniyor: false, uyariEsigiGun: 45, bootstrapTarihi: '2026-11-20', alanlar: [ALAN],
    };
    expect(KesifListeSonucuSemasi.safeParse(liste).success).toBe(true);
    expect(KESIF_SEMALARI['kesif.alanEkle'].params.safeParse({ alan: ' https://Ornek.com/x ' }).success).toBe(true);
    expect(KESIF_SEMALARI['kesif.alanEkle'].params.safeParse({ alan: 'ab' }).success).toBe(false);
    expect(KESIF_SEMALARI['kesif.alanSil'].params.safeParse({ alan: 'Ornek.com' }).success).toBe(false);
    expect(KESIF_SEMALARI['kesif.tara'].params.safeParse({}).success).toBe(true);
    expect(KESIF_SEMALARI['kesif.liste'].params.safeParse({ kurumId: 'meanval' }).success).toBe(true);
  });
});

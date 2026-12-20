import { describe, expect, it } from 'vitest';
import {
  HESAP_HATA_KODLARI, HesapBaglantiSonucuSemasi, HesapBaglantiTestParamsSemasi, HesapEtiketDuzenleParamsSemasi,
  HesapEtiketDuzenleSonucuSemasi, HesapKayitListesiParamsSemasi, HesapKayitListesiSonucuSemasi,
} from '../src/hesap.js';
import type { HesapBaglantiSonucu, HesapKaydiGorunumu } from '../src/hesap.js';
import { MetodSemasi, SONUC_SOZLESMELERI } from '../src/rpc.js';

const baglanti: HesapBaglantiSonucu = {
  hesapId: 'claude-ana', saglayici: 'claude', durum: 'bagli', neden: null, testZamani: 1_700_000_000_000,
};

const kayit: HesapKaydiGorunumu = {
  hesapId: 'claude-ana', saglayici: 'claude', etiket: 'Ana', varsayilan: true, yonetilen: false, baglanti: null,
};

describe('hesap.etiketDuzenle', () => {
  it('etiketi kırpar; boş ve yalnız boşluk kaldırma anlamına gelir', () => {
    expect(HesapEtiketDuzenleParamsSemasi.parse({ hesapId: 'claude-ana', etiket: '  Ana  ' }).etiket).toBe('Ana');
    expect(HesapEtiketDuzenleParamsSemasi.parse({ hesapId: 'claude-ana', etiket: '' }).etiket).toBe('');
    expect(HesapEtiketDuzenleParamsSemasi.parse({ hesapId: 'claude-ana', etiket: '   ' }).etiket).toBe('');
    expect(HesapEtiketDuzenleParamsSemasi.parse({ hesapId: 'claude-ana', etiket: 'kullanici@ornek' }).etiket)
      .toBe('kullanici@ornek');
  });

  it('uzun, kontrol karakterli, fazladan alanlı ya da geçersiz kimlikli isteği reddeder', () => {
    const red = (deger: unknown): boolean => HesapEtiketDuzenleParamsSemasi.safeParse(deger).success;
    expect(red({ hesapId: 'claude-ana', etiket: 'a'.repeat(81) })).toBe(false);
    expect(red({ hesapId: 'claude-ana', etiket: 'a'.repeat(80) })).toBe(true);
    expect(red({ hesapId: 'claude-ana', etiket: 'a\nb' })).toBe(false);
    expect(red({ hesapId: 'claude-ana', etiket: 'a\tb' })).toBe(false);
    expect(red({ hesapId: 'claude-ana', etiket: 'Ana', home: '/tmp' })).toBe(false);
    expect(red({ hesapId: '../x', etiket: 'Ana' })).toBe(false);
    expect(red({ hesapId: '', etiket: 'Ana' })).toBe(false);
  });

  it('sonuç etiketi null ya da dolu dizgedir; boş dizge olamaz', () => {
    expect(HesapEtiketDuzenleSonucuSemasi.safeParse({ hesapId: 'claude-ana', etiket: null }).success).toBe(true);
    expect(HesapEtiketDuzenleSonucuSemasi.safeParse({ hesapId: 'claude-ana', etiket: 'Ana' }).success).toBe(true);
    expect(HesapEtiketDuzenleSonucuSemasi.safeParse({ hesapId: 'claude-ana', etiket: '' }).success).toBe(false);
  });

  it('etiket hata kodu tanımlı', () => {
    expect(HESAP_HATA_KODLARI.etiketGecersiz).toBe('etiket_gecersiz');
  });
});

describe('hesap.baglantiTest', () => {
  it('üç durumu kabul eder', () => {
    expect(HesapBaglantiSonucuSemasi.safeParse(baglanti).success).toBe(true);
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, durum: 'bagliDegil' }).success).toBe(true);
    expect(HesapBaglantiSonucuSemasi.safeParse({
      ...baglanti, saglayici: 'agy', durum: 'denetlenemedi', neden: 'yanit_yok',
    }).success).toBe(true);
    expect(HesapBaglantiTestParamsSemasi.safeParse({ hesapId: 'agy-ana' }).success).toBe(true);
  });

  it('bilinmeyen değeri, eksik zamanı ve fazladan alanı reddeder (CLI çıktısı sızamaz)', () => {
    const zamansiz: Partial<HesapBaglantiSonucu> = { ...baglanti };
    delete zamansiz.testZamani;
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, durum: 'belki' }).success).toBe(false);
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, neden: 'baska' }).success).toBe(false);
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, saglayici: 'gemini' }).success).toBe(false);
    expect(HesapBaglantiSonucuSemasi.safeParse(zamansiz).success).toBe(false);
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, testZamani: -1 }).success).toBe(false);
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, cikti: 'Logged in' }).success).toBe(false);
    expect(HesapBaglantiSonucuSemasi.safeParse({ ...baglanti, email: 'a@b.c' }).success).toBe(false);
    expect(HesapBaglantiTestParamsSemasi.safeParse({ hesapId: 'agy-ana', zorla: true }).success).toBe(false);
  });
});

describe('hesap.liste', () => {
  it('bağlantısız ve bağlantılı kaydı kabul eder', () => {
    expect(HesapKayitListesiParamsSemasi.safeParse({}).success).toBe(true);
    expect(HesapKayitListesiSonucuSemasi.safeParse({ hesaplar: [] }).success).toBe(true);
    expect(HesapKayitListesiSonucuSemasi.safeParse({
      hesaplar: [kayit, { ...kayit, hesapId: 'codex-ek', saglayici: 'codex', etiket: null, varsayilan: false,
        yonetilen: true, baglanti: { ...baglanti, hesapId: 'codex-ek', saglayici: 'codex' } }],
    }).success).toBe(true);
  });

  it('klasör yolu (home) gibi fazladan alanı reddeder', () => {
    expect(HesapKayitListesiSonucuSemasi.safeParse({ hesaplar: [{ ...kayit, home: '/Users/x/.claude' }] }).success)
      .toBe(false);
    expect(HesapKayitListesiSonucuSemasi.safeParse({ hesaplar: [{ ...kayit, etiket: '' }] }).success).toBe(false);
    expect(HesapKayitListesiParamsSemasi.safeParse({ tum: true }).success).toBe(false);
  });
});

describe('RPC kaydı', () => {
  it('üç metot sözleşmede ve kayıt modunda ad taşır sayılır', () => {
    for (const metod of ['hesap.liste', 'hesap.etiketDuzenle', 'hesap.baglantiTest'] as const) {
      expect(MetodSemasi.parse(metod)).toBe(metod);
      const sozlesme = SONUC_SOZLESMELERI[metod];
      expect(sozlesme).toBeDefined();
      expect(sozlesme?.adIcermez).toBe(false);
    }
    expect(SONUC_SOZLESMELERI['hesap.liste']?.sema.safeParse({ hesaplar: [kayit] }).success).toBe(true);
    expect(SONUC_SOZLESMELERI['hesap.baglantiTest']?.sema.safeParse(baglanti).success).toBe(true);
  });
});

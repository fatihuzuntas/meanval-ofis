import { describe, expect, it } from 'vitest';
import {
  karsilikKurus, KISISEL_METOTLAR, KurBilgisiSemasi, KurListeSonucuSemasi, MetodSemasi, OneriGirdisiSemasi, SONUC_SOZLESMELERI,
  tlKarsiligi,
} from '../src/index.js';

describe('döviz kuru ve TL tahsilat', () => {
  it('karşılık ve TL karşılığı yarım yukarı yuvarlanır (Showcase ile aynı)', () => {
    expect(karsilikKurus(500_000, 500_000)).toBe(10_000);
    expect(karsilikKurus(496_000, 500_000)).toBe(9_920);
    expect(karsilikKurus(250_000, 500_000)).toBe(5_000);
    expect(karsilikKurus(506_300, 506_286)).toBe(10_000);
    expect(tlKarsiligi(10_000, 506_286)).toBe(506_286);
    // Kartta gösterilen TL aynen ödenince alacak kuruşu kuruşuna kapanır.
    expect(tlKarsiligi(9_999, 435_678)).toBe(435_634);
    expect(karsilikKurus(435_634, 435_678)).toBe(9_999);
  });

  it('kur bilgisi, ödendi tahsilatı ve ana teklif girdisi', () => {
    expect(KurBilgisiSemasi.safeParse({ kurE4: 506_286, bultenGunu: '2026-11-24', kaynak: 'tcmb', eski: false }).success).toBe(true);
    expect(KurBilgisiSemasi.safeParse({ kurE4: 9_999, bultenGunu: '2026-11-24', kaynak: 'tcmb', eski: false }).success).toBe(false);
    const odendi = { eylem: 'showcase_odendi', tarih: '2026-11-25', dekont: null };
    expect(OneriGirdisiSemasi.safeParse(odendi).success).toBe(true);
    expect(OneriGirdisiSemasi.safeParse({ ...odendi, tahsilat: { tutarKurus: 506_300, kurE4: null } }).success).toBe(true);
    expect(OneriGirdisiSemasi.safeParse({ ...odendi, tahsilat: { tutarKurus: 506_300, kurE4: 1 } }).success).toBe(false);
    const ana = { eylem: 'showcase_ana_teklif', tutar: 150_000, faturali: false, baslik: 'Yeni site', gecerlilik: null };
    expect(OneriGirdisiSemasi.safeParse(ana).success).toBe(true);
    expect(OneriGirdisiSemasi.safeParse({ ...ana, musteriId: '11111111-1111-4111-8111-111111111111' }).success).toBe(true);
    expect(OneriGirdisiSemasi.safeParse({ ...ana, baslik: '  ' }).success).toBe(false);
  });

  it('kur.liste: sözleşmeli, kişisel değil, kayıt modu geçişinde ret', () => {
    expect(MetodSemasi.options).toContain('kur.liste');
    expect(SONUC_SOZLESMELERI['kur.liste']).toMatchObject({ adIcermez: true, modGecisindeRet: true });
    expect(KISISEL_METOTLAR.has('kur.liste')).toBe(false);
    expect(KurListeSonucuSemasi.safeParse({
      gizli: false, sonBasariliGun: '2026-11-24',
      kurlar: [{ para: 'USD', gun: '2026-11-24', kaynak: 'elle', kurE4: 505_000, cekildiAt: 1 }],
    }).success).toBe(true);
    expect(KurListeSonucuSemasi.safeParse({ gizli: true, kurlar: [{ para: 'GBP' }], sonBasariliGun: null }).success).toBe(false);
  });
});

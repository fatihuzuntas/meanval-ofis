import { describe, expect, it } from 'vitest';
import {
  BaglantiShowcaseDurumuSemasi, HIZMET_TURU_ETIKETLERI, HizmetTuruSemasi, KISISEL_METOTLAR, MetodSemasi, MUSTERI_METOTLARI,
  MUSTERI_SEMALARI, MusteriFinansDokumuSonucuSemasi, MusteriKimligiSemasi, MusteriListeSonucuSemasi, OlaySemasi,
  VadeKalemiSemasi,
} from '../src/index.js';

const BOS_TOPLAM = {
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
};
const SATIR = {
  id: '11111111-1111-4111-8111-111111111111', ad: 'Ornek', sirket: null, crmDurumu: 'aktif', iliski: null,
  arsivli: false, kaynaktaSilindi: false, hizmetAdedi: 0, sahiplikBelirsizAdedi: 0, sonrakiYenileme: null,
  acikAlacak: BOS_TOPLAM, gecikmisOdemeAdedi: 0,
};
const LISTE = {
  gizli: false, durum: 'guncel', kesitAt: 1, cekildiAt: 2, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [SATIR],
};
const MUSTERI_ALANLARI = { musteriId: SATIR.id, musteriAd: 'Ornek', musteriArsivli: false };
const ALACAK = {
  id: '55555555-5555-4555-8555-555555555555', hizmetId: null, aciklama: 'Bakım', durum: 'bekliyor', vade: '2027-06-01',
  kalanGun: 188, gecikmis: false, odemeTarihi: null, tutar: { kurus: 150000, paraBirimi: 'TRY' }, kaynaktaSilindi: false,
  ...MUSTERI_ALANLARI,
};
const HIZMET = {
  id: '44444444-4444-4444-8444-444444444444', tur: 'bakim', etiket: null, saglayici: null, donemBaslangic: null,
  donemBitis: '2027-01-15', kalanGun: 51, donemYil: 1, tutar: null, hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri',
  aktif: true, kaynaktaSilindi: false, ...MUSTERI_ALANLARI,
};
const DOKUM = {
  gizli: false, durum: 'guncel', kesitAt: 1, cekildiAt: 2, nesil: 1, sonHata: null,
  alacaklar: [ALACAK], alacakToplamAdedi: 1, gecikmisAdedi: 0, acikToplam: BOS_TOPLAM, gecikmisToplam: BOS_TOPLAM,
  yenilemeler: [HIZMET], yenilemeToplamAdedi: 1, tahsilatlar: [], tahsilatToplamAdedi: 0,
};

describe('müşteri sözleşmeleri', () => {
  it('musteri.* metotları kayıtlı, kişisel sayılmaz; olay türü tanınır', () => {
    expect(MUSTERI_METOTLARI).toEqual(['musteri.liste', 'musteri.detay', 'musteri.esitle', 'musteri.finansDokumu']);
    expect(MetodSemasi.options).toHaveLength(219);
    for (const m of MUSTERI_METOTLARI) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(false);
    }
    expect(OlaySemasi.safeParse({ type: 'musteri.guncellendi', ts: 1, musteriAdedi: 2 }).success).toBe(true);
  });

  it('params katı; kimlik tireli hex', () => {
    expect(MUSTERI_SEMALARI['musteri.liste'].params.safeParse({ kapsam: 'tumu' }).success).toBe(true);
    expect(MUSTERI_SEMALARI['musteri.liste'].params.safeParse({ ek: 1 }).success).toBe(false);
    expect(MUSTERI_SEMALARI['musteri.esitle'].params.safeParse({}).success).toBe(true);
    expect(MusteriKimligiSemasi.safeParse('AAAAAAAA-1111-0111-0111-111111111111').success).toBe(true);
    expect(MusteriKimligiSemasi.safeParse('musteri-1').success).toBe(false);
  });

  it('liste sonucu fazladan alanı ve 500 üstünü reddeder', () => {
    expect(MusteriListeSonucuSemasi.safeParse(LISTE).success).toBe(true);
    expect(MusteriListeSonucuSemasi.safeParse({ ...LISTE, ek: 1 }).success).toBe(false);
    expect(MusteriListeSonucuSemasi.safeParse({ ...LISTE, musteriler: Array.from({ length: 501 }, () => SATIR) }).success).toBe(false);
    expect(MusteriListeSonucuSemasi.safeParse({ ...LISTE, musteriler: [{ ...SATIR, iliski: 'bayi' }] }).success).toBe(false);
  });

  it('finans dökümü params katı; sonuç fazladan alanı ve 500 üstü alacağı reddeder', () => {
    const p = MUSTERI_SEMALARI['musteri.finansDokumu'].params;
    expect(p.safeParse({}).success).toBe(true);
    expect(p.safeParse({ ek: 1 }).success).toBe(false);
    expect(MusteriFinansDokumuSonucuSemasi.safeParse(DOKUM).success).toBe(true);
    expect(MusteriFinansDokumuSonucuSemasi.safeParse({ ...DOKUM, kirpildi: true }).success).toBe(true);
    expect(MusteriFinansDokumuSonucuSemasi.safeParse({ ...DOKUM, ek: 1 }).success).toBe(false);
    expect(MusteriFinansDokumuSonucuSemasi.safeParse({ ...DOKUM, alacaklar: [{ ...ALACAK, ek: 1 }] }).success).toBe(false);
    expect(MusteriFinansDokumuSonucuSemasi.safeParse({ ...DOKUM, yenilemeler: [{ ...HIZMET, musteriAd: undefined }] }).success)
      .toBe(false);
    expect(MusteriFinansDokumuSonucuSemasi.safeParse({ ...DOKUM, alacaklar: Array.from({ length: 501 }, () => ALACAK) }).success)
      .toBe(false);
  });

  it('hizmet türü dokuz değer, hepsinin etiketi var; vade kalemi ödeme yönü isteğe bağlı', () => {
    expect(HizmetTuruSemasi.options).toHaveLength(9);
    for (const t of HizmetTuruSemasi.options) expect(HIZMET_TURU_ETIKETLERI[t]).toBeTruthy();
    const kalem = { kaynak: 'customer_service', kaynakId: 'k', kurum: 'meanval', tur: 'hosting', yon: 'yenile', vade: null,
      kalanGun: null, dilim: 'tarih_eksik', sinif: 'is' };
    expect(VadeKalemiSemasi.safeParse(kalem).success).toBe(true);
    expect(VadeKalemiSemasi.safeParse({ ...kalem, odemeYonu: 'musteri_oder' }).success).toBe(true);
    expect(VadeKalemiSemasi.safeParse({ ...kalem, odemeYonu: 'biz' }).success).toBe(false);
  });

  it('Bağlantılar Showcase durumu defter alanını isteğe bağlı taşır', () => {
    const d = { hedef: 'var', okuma: 'var', yazma: 'yok' };
    expect(BaglantiShowcaseDurumuSemasi.safeParse(d).success).toBe(true);
    expect(BaglantiShowcaseDurumuSemasi.safeParse({ ...d, defter: 'okunamadi' }).success).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  KayitDuzeltmeVerisiSemasi, MUSTERI_EKSIK_SEMALARI, MusteriEksikKartAcParamsSemasi, MusteriEksiklerSonucuSemasi,
  SAHIPLIK_SORUN_KODLARI, SAHIPLIK_SORUN_METINLERI, sahiplikSorunlari, YeniHizmetSemasi,
} from '../src/musteriEksik.js';

const M = '11111111-1111-4111-8111-111111111111';
const H = '22222222-2222-4222-8222-222222222222';
const H2 = '33333333-3333-4333-8333-333333333333';

const YENI = {
  tur: 'alan_adi', etiket: null, tanimlayici: 'ornek.com', saglayici: 'Kayıtçı', donemBaslangic: '2026-01-01',
  donemBitis: '2027-01-01', donemYil: 1, tutarKurus: 50_000, paraBirimi: 'TRY', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri',
} as const;

const satir = (s: Partial<Parameters<typeof sahiplikSorunlari>[0]>) =>
  sahiplikSorunlari({ tur: 'sunucu', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', tutar: 100, ...s });

describe('sahiplikSorunlari (Showcase sahiplikDogrula portu)', () => {
  it('geçerli satırlar sorunsuz', () => {
    expect(satir({})).toEqual([]);
    expect(satir({ odeyen: 'musteri', hesapSahibi: 'musteri', yansitma: 'yok', tutar: null })).toEqual([]);
    expect(satir({ odeyen: 'bilinmiyor', yansitma: 'dogrulanacak' })).toEqual([]);
    expect(satir({ yansitma: 'bakima_dahil', tutar: undefined })).toEqual([]);
    expect(satir({ tur: 'bakim', yansitma: 'dogrulanacak' })).toEqual([]);
  });

  it('geçersiz enum değerleri alan başına raporlanır', () => {
    expect(satir({ hesapSahibi: 'x', odeyen: 'y', yansitma: 'z' }).filter((s) => s.kod === 'invalid_enum_value'))
      .toEqual([
        { alan: 'hesapSahibi', kod: 'invalid_enum_value' }, { alan: 'odeyen', kod: 'invalid_enum_value' },
        { alan: 'yansitma', kod: 'invalid_enum_value' },
      ]);
  });

  it('müşteri öderse yansıtma yok olmalı', () => {
    expect(satir({ odeyen: 'musteri', yansitma: 'ayri' })).toEqual([{ alan: 'yansitma', kod: 'musteri_oder_yansitilmaz' }]);
  });

  it('yansıtılmayan kalemde tutar olamaz (0 da dolu sayılır)', () => {
    expect(satir({ yansitma: 'bakima_dahil', tutar: 0 })).toEqual([{ alan: 'tutar', kod: 'yansitilmayan_tutar' }]);
    expect(satir({ odeyen: 'musteri', yansitma: 'yok', tutar: 5 })).toEqual([{ alan: 'tutar', kod: 'yansitilmayan_tutar' }]);
  });

  it('ödeyen bilinmiyorsa yansıtma doğrulanacak olmalı', () => {
    expect(satir({ odeyen: 'bilinmiyor', yansitma: 'ayri' })).toEqual([{ alan: 'yansitma', kod: 'odeyen_dogrulanmali' }]);
  });

  it('bakım yalnız ayrı/doğrulanacak ve müşteri ödemez', () => {
    expect(satir({ tur: 'bakim', yansitma: 'bakima_dahil', tutar: null }))
      .toEqual([{ alan: 'yansitma', kod: 'bakim_yansitmasi_gecersiz' }]);
    expect(satir({ tur: 'bakim', odeyen: 'musteri', yansitma: 'yok', tutar: null }))
      .toEqual([{ alan: 'yansitma', kod: 'bakim_yansitmasi_gecersiz' }]);
  });

  it('her kodun Türkçe metni var', () => {
    for (const k of SAHIPLIK_SORUN_KODLARI) expect(SAHIPLIK_SORUN_METINLERI[k].length).toBeGreaterThan(0);
  });
});

describe('musteri.eksikKartAc', () => {
  const mevcut = { musteri: { mod: 'mevcut', musteriId: M }, guncellemeler: [], yeniHizmetler: [] };

  it('mevcut müşteri: ilişki, güncelleme ya da yeni hizmetten biri yeter', () => {
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, musteri: { ...mevcut.musteri, iliski: 'dogrudan' } }).success).toBe(true);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [{ hizmetId: H, set: { aktif: false } }] }).success)
      .toBe(true);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, yeniHizmetler: [YENI] }).success).toBe(true);
  });

  it('boş değişiklik ve boş set reddedilir', () => {
    expect(MusteriEksikKartAcParamsSemasi.safeParse(mevcut).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [{ hizmetId: H, set: {} }] }).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({
      ...mevcut, guncellemeler: [{ hizmetId: H, set: { saglayici: undefined } }],
    }).success).toBe(false);
  });

  it('katı: bilinmeyen alan ve yinelenen hizmet reddedilir', () => {
    const g = { hizmetId: H, set: { tutarKurus: 100, paraBirimi: 'USD' } };
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [g], ek: 1 }).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [{ ...g, set: { ...g.set, ad: 'x' } }] }).success)
      .toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [g, { ...g, hizmetId: H2 }] }).success).toBe(true);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [g, g] }).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: [{ hizmetId: H, set: { tutarKurus: -1 } }] }).success)
      .toBe(false);
  });

  it('yeni müşteri: güncelleme yok, en az bir yeni hizmet', () => {
    const yeni = { mod: 'yeni', ad: 'Ornek', sirket: null, slug: 'ornek-ltd', iliski: 'dogrudan' };
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ musteri: yeni, guncellemeler: [], yeniHizmetler: [YENI] }).success).toBe(true);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ musteri: yeni, guncellemeler: [], yeniHizmetler: [] }).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({
      musteri: yeni, guncellemeler: [{ hizmetId: H, set: { aktif: true } }], yeniHizmetler: [YENI],
    }).success).toBe(false);
    for (const slug of ['Ornek', 'or--nek', '-ornek']) {
      expect(MusteriEksikKartAcParamsSemasi.safeParse({ musteri: { ...yeni, slug }, guncellemeler: [], yeniHizmetler: [YENI] }).success)
        .toBe(false);
    }
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ musteri: { ...yeni, iliski: undefined }, guncellemeler: [], yeniHizmetler: [YENI] }).success)
      .toBe(false);
  });

  it('50 satır sınırı güncelleme + yeni toplamına uygulanır', () => {
    const g = Array.from({ length: 30 }, (_, i) => ({ hizmetId: `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`, set: { aktif: false } }));
    const y = Array.from({ length: 21 }, () => ({ ...YENI, tur: 'sunucu', tanimlayici: null }));
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: g, yeniHizmetler: y }).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, guncellemeler: g, yeniHizmetler: y.slice(1) }).success).toBe(true);
  });

  it('aynı kartta yansıtılan iki alan adı tekil olmalı', () => {
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, yeniHizmetler: [YENI, YENI] }).success).toBe(false);
    const musteriOder = { ...YENI, odeyen: 'musteri', hesapSahibi: 'musteri', yansitma: 'yok', tutarKurus: null };
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...mevcut, yeniHizmetler: [YENI, musteriOder] }).success).toBe(true);
  });
});

describe('yeni hizmet', () => {
  it('yalnız alan_adi, sunucu, mail', () => {
    expect(YeniHizmetSemasi.safeParse({ ...YENI, tur: 'mail', tanimlayici: null }).success).toBe(true);
    expect(YeniHizmetSemasi.safeParse({ ...YENI, tur: 'bakim', tanimlayici: null }).success).toBe(false);
  });

  it('alan_adi için küçük harf FQDN zorunlu; diğerlerinde isteğe bağlı', () => {
    for (const tanimlayici of [null, 'Ornek.com', 'ornek', 'ornek.123']) {
      expect(YeniHizmetSemasi.safeParse({ ...YENI, tanimlayici }).success, String(tanimlayici)).toBe(false);
    }
    expect(YeniHizmetSemasi.safeParse({ ...YENI, tur: 'sunucu', tanimlayici: null }).success).toBe(true);
    expect(YeniHizmetSemasi.safeParse({ ...YENI, tur: 'sunucu', tanimlayici: 'SRV-1' }).success).toBe(false);
  });

  it('sahiplik kuralları yeni hizmette de denetlenir', () => {
    const r = YeniHizmetSemasi.safeParse({ ...YENI, odeyen: 'musteri' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain('musteri_oder_yansitilmaz');
    expect(YeniHizmetSemasi.safeParse({ ...YENI, yansitma: 'yok', odeyen: 'musteri', tutarKurus: 1 }).success).toBe(false);
    expect(YeniHizmetSemasi.safeParse({ ...YENI, odeyen: 'bilinmiyor', yansitma: 'dogrulanacak' }).success).toBe(true);
  });
});

describe('kart verisi ve eksikler sonucu', () => {
  it('kayit_duzeltme verisi katı ve kart kurallarını taşır', () => {
    const veri = {
      tur: 'kayit_duzeltme', eylem: 'showcase_kayit_duzeltme', musteri: { mod: 'mevcut', musteriId: M, iliski: 'ic_marka' },
      guncellemeler: [], yeniHizmetler: [],
    };
    expect(KayitDuzeltmeVerisiSemasi.safeParse(veri).success).toBe(true);
    expect(KayitDuzeltmeVerisiSemasi.safeParse({ ...veri, eylem: 'showcase_bitis' }).success).toBe(false);
    expect(KayitDuzeltmeVerisiSemasi.safeParse({ ...veri, musteri: { mod: 'mevcut', musteriId: M } }).success).toBe(false);
  });

  it('sonuç: gizli iken liste boş; satırlar katı', () => {
    const hizmet = {
      hizmetId: H, tur: 'sunucu', etiket: null, tanimlayici: null, saglayici: null, donemBaslangic: null, donemBitis: '2027-01-01',
      tutar: null, paraBirimi: 'TRY', hesapSahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak', aktif: true,
      eksikler: ['saglayici', 'donem_baslangic', 'hesap_sahibi', 'odeyen', 'yansitma', 'tutar'], acikOdemeAdedi: 0,
      tutarsizOdemeAdedi: 0, yazilabilir: true, acikOdemeler: [{
        odemeId: H2, aciklama: 'Yenileme', vade: '2026-12-01', durum: 'gecikti', tutar: null, tur: 'hizmet', faturali: false,
        yazilabilir: true,
      }],
    };
    const musteri = {
      musteriId: M, ad: 'Ornek', iliski: null, durum: 'pasif', yazilabilir: true, eksikler: ['iliski'], acikKartId: null, hizmetler: [hizmet],
      teklifler: [{
        teklifId: H2, baslik: 'Site', durum: 'kabul', toplam: null, paraBirimi: 'TRY', gecerlilik: null, eksikler: ['teklif_toplam'],
        yazilabilir: true,
      }],
    };
    const sonuc = {
      gizli: false, durum: 'guncel', kesitAt: 1, musteriler: [musteri], sayilar: { musteri: 1, toplam: 8, yazilabilir: 7, saltOkunur: 1 },
    };
    const sema = MUSTERI_EKSIK_SEMALARI['musteri.eksikler'];
    expect(sema.params.safeParse({}).success).toBe(true);
    expect(sema.params.safeParse({ musteriId: M }).success).toBe(false);
    expect(MusteriEksiklerSonucuSemasi.safeParse(sonuc).success).toBe(true);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ ...sonuc, gizli: true }).success).toBe(false);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ ...sonuc, gizli: true, musteriler: [] }).success).toBe(true);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ ...sonuc, musteriler: [{ ...musteri, eksikler: ['bilinmeyen'] }] }).success).toBe(false);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ ...sonuc, musteriler: [{ ...musteri, ek: 1 }] }).success).toBe(false);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ ...sonuc, musteriler: [{ ...musteri, durum: null }] }).success).toBe(true);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ ...sonuc, musteriler: [{ ...musteri, durum: 'arsiv' }] }).success).toBe(false);
    const odemeli = (o: Record<string, unknown>) => ({
      ...sonuc, musteriler: [{ ...musteri, hizmetler: [{ ...hizmet, acikOdemeler: [{ ...hizmet.acikOdemeler[0], ...o }] }] }],
    });
    expect(MusteriEksiklerSonucuSemasi.safeParse(odemeli({ durum: 'odendi' })).success).toBe(false);
    expect(MusteriEksiklerSonucuSemasi.safeParse(odemeli({ tur: 'taksit' })).success).toBe(false);
    expect(MUSTERI_EKSIK_SEMALARI['musteri.eksikKartAc'].sonuc.safeParse({ oneriId: 3 }).success).toBe(true);
  });

  it('mevcut müşteride yalnız durum değişikliği yeter; durum kümesi sabit', () => {
    const p = { musteri: { mod: 'mevcut', musteriId: M, durum: 'pasif' }, guncellemeler: [], yeniHizmetler: [] };
    expect(MusteriEksikKartAcParamsSemasi.safeParse(p).success).toBe(true);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({ ...p, musteri: { ...p.musteri, durum: 'arsiv' } }).success).toBe(false);
    expect(MusteriEksikKartAcParamsSemasi.safeParse({
      ...p, musteri: { mod: 'yeni', ad: 'A', sirket: null, slug: 'a', iliski: 'dogrudan', durum: 'aktif' }, yeniHizmetler: [YENI],
    }).success).toBe(false);
  });
});

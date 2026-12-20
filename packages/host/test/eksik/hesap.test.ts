import {
  EKSIK_HIZMET_AZAMI, EKSIK_MUSTERI_AZAMI, EKSIK_ODEME_AZAMI, EKSIK_TEKLIF_AZAMI, MusteriEksiklerSonucuSemasi,
} from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { eksikGovdesi } from '../../src/eksik/hesap.js';
import type {
  HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri, TeklifYansimaSatiri,
} from '../../src/musteri/depo.js';

const BUGUN = '2026-11-26';
const kimlik = (on: string, n: number): string => `${on}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const MUSTERI = kimlik('a', 1);
const HIZMET = kimlik('b', 1);
const iz = { nesil: 1, cekildi_at: 1, silindi_at: null };

const musteri = (d: Partial<MusteriYansimaSatiri> = {}): MusteriYansimaSatiri => ({
  ...iz, id: MUSTERI, slug: 'ornek', ad: 'Örnek Müşteri', sirket: null, durum: 'aktif', iliski: 'dogrudan',
  arsiv_at: null, olusturma_at: null, guncelleme_at: null, revizyon: 2, ucret_erteleme_bitis: null, ucret_erteleme_gerekce: null, ...d,
});
const hizmet = (d: Partial<HizmetYansimaSatiri> = {}): HizmetYansimaSatiri => ({
  ...iz, id: HIZMET, musteri_id: MUSTERI, tur: 'alan_adi', etiket: 'Örnek Alan Adı', saglayici: 'Örnek Sağlayıcı',
  donem_baslangic: '2026-01-01', donem_bitis: '2027-01-01', donem_yil: 1, tutar_kurus: 1000, para_birimi: 'USD',
  hesap_sahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', aktif: 1, olusturma_at: null, guncelleme_at: null,
  revizyon: 3, tanimlayici: 'ornek.test', bitis_kaynagi: null, bitis_dogrulama_at: null, kok_tarih: null, dahil_bitis: null, ...d,
});
const odeme = (n: number, d: Partial<OdemeYansimaSatiri> = {}): OdemeYansimaSatiri => ({
  ...iz, id: kimlik('c', n), musteri_id: MUSTERI, hizmet_id: HIZMET, aciklama: 'Örnek Ödeme', durum: 'bekliyor',
  vade: '2027-12-31', odeme_tarihi: null, tutar_kurus: null, para_birimi: 'USD', olusturma_at: null,
  tur: null, donem_baslangic: null, donem_bitis: null, revizyon: null, bolunen_id: null, tahsilat_ref: null,
  fatura_id: null, fatura_muaf_gerekce: null, fatura_muaf_at: null, teklif_id: null, ...d,
});
const teklif = (n: number, d: Partial<TeklifYansimaSatiri> = {}): TeklifYansimaSatiri => ({
  ...iz, id: kimlik('d', n), musteri_id: MUSTERI, baslik: 'Örnek Teklif', durum: 'gonderildi', toplam_kurus: null,
  para_birimi: 'EUR', gecerlilik: null, olusturma_at: null, guncelleme_at: null,
  tur: null, ust_teklif_id: null, fiyat_ref: null, revizyon: null, ...d,
});

describe('eksik gövdesi', () => {
  it('müşteri ilişkisini ve etkin hizmetin altı eksik alanını kart kimliğiyle döner', () => {
    const g = eksikGovdesi([musteri({ iliski: null })], [hizmet({
      hesap_sahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak', saglayici: null,
      donem_baslangic: null, tutar_kurus: null,
    })], [], [], BUGUN, new Map([[MUSTERI, 48]]));
    expect(g.musteriler).toEqual([{
      musteriId: MUSTERI, ad: 'Örnek Müşteri', iliski: null, durum: 'aktif', yazilabilir: true, eksikler: ['iliski'], acikKartId: 48,
      teklifler: [], hizmetler: [{
        hizmetId: HIZMET, tur: 'alan_adi', etiket: 'Örnek Alan Adı', tanimlayici: 'ornek.test', saglayici: null,
        donemBaslangic: null, donemBitis: '2027-01-01', tutar: null, paraBirimi: 'USD', hesapSahibi: 'bilinmiyor', odeyen: 'bilinmiyor',
        yansitma: 'dogrulanacak', aktif: true, yazilabilir: true, acikOdemeAdedi: 0, tutarsizOdemeAdedi: 0, acikOdemeler: [],
        eksikler: ['hesap_sahibi', 'odeyen', 'yansitma', 'tutar', 'saglayici', 'donem_baslangic'],
      }],
    }]);
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 7, yazilabilir: 7, saltOkunur: 0 });
    expect(g.kirpildi).toBeUndefined();
  });

  it.each([
    { yansitma: 'ayri', eksikler: ['tutar'] },
    { yansitma: 'dogrulanacak', eksikler: ['yansitma', 'tutar'] },
    { yansitma: 'yok', eksikler: [] },
    { yansitma: 'bakima_dahil', eksikler: [] },
  ])('$yansitma kipinde boş tutarı kurala göre işler', ({ yansitma, eksikler }) => {
    const g = eksikGovdesi([musteri({ iliski: null })], [hizmet({ yansitma, tutar_kurus: null })], [], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler.map((h) => h.eksikler)).toEqual(eksikler.length > 0 ? [eksikler] : []);
  });

  it('bakımda hizmet tutarı, sağlayıcı ve dönem başlangıcını atlar', () => {
    const bakim = { tur: 'bakim', saglayici: null, donem_baslangic: null, tutar_kurus: null };
    const g = eksikGovdesi([musteri()], [
      hizmet({ ...bakim, hesap_sahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak' }),
      hizmet({ ...bakim, id: kimlik('b', 2) }),
    ], [], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler.map((h) => h.eksikler)).toEqual([['hesap_sahibi', 'odeyen', 'yansitma']]);
  });

  it('pasif hizmette yalnız açık ödeme uyarısı verir, açık ödemesi yoksa satırı atlar', () => {
    const pasif = { aktif: 0, hesap_sahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak',
      saglayici: null, donem_baslangic: null, tutar_kurus: null };
    const ikinci = kimlik('b', 2);
    const g = eksikGovdesi([musteri()], [hizmet(pasif), hizmet({ ...pasif, id: ikinci })], [
      odeme(1), odeme(2, { durum: 'gecikti', tutar_kurus: 0 }), odeme(3, { hizmet_id: ikinci, durum: 'odendi' }),
    ], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler).toMatchObject([{
      hizmetId: HIZMET, aktif: false, acikOdemeAdedi: 2, tutarsizOdemeAdedi: 1, eksikler: ['pasif_acik_odeme'],
    }]);
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 1, yazilabilir: 0, saltOkunur: 1 });
  });

  it('tutarı boş açık ödemeleri etkin hizmete tek kodla bağlar ve ayrı sayar', () => {
    const ikinci = kimlik('b', 2);
    const g = eksikGovdesi([musteri()], [hizmet({ tutar_kurus: 0 }), hizmet({ id: ikinci, tur: 'bakim' })], [
      odeme(1), odeme(2, { durum: 'gecikti' }), odeme(3, { tutar_kurus: 0 }), odeme(4, { durum: 'odendi' }),
      odeme(5, { silindi_at: 2 }), odeme(6, { durum: 'iptal' }), odeme(7, { hizmet_id: null }),
      odeme(8, { musteri_id: kimlik('a', 2) }), odeme(9, { hizmet_id: ikinci }),
    ], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler).toMatchObject([
      { hizmetId: HIZMET, tutar: { kurus: 0, paraBirimi: 'USD' }, eksikler: ['odeme_tutar'], acikOdemeAdedi: 3, tutarsizOdemeAdedi: 2 },
      { hizmetId: ikinci, eksikler: ['odeme_tutar'], acikOdemeAdedi: 1, tutarsizOdemeAdedi: 1 },
    ]);
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 2, yazilabilir: 0, saltOkunur: 2 });
  });

  it('hizmet tutarı eksikken onun dolduracağı boş alacaklar `odeme_tutar` sayılmaz; gecikmiş, bakım ve faturalılar sayılır', () => {
    const bosTutar = { tutar_kurus: null, yansitma: 'ayri' };
    const sadeceDolan = eksikGovdesi([musteri()], [hizmet(bosTutar)], [odeme(1), odeme(2)], [], BUGUN, new Map());
    expect(sadeceDolan.musteriler[0]?.hizmetler).toMatchObject([{ eksikler: ['tutar'], tutarsizOdemeAdedi: 2 }]);
    for (const kalan of [{ durum: 'gecikti' }, { tur: 'bakim' }, { fatura_id: kimlik('e', 1) }] satisfies Partial<OdemeYansimaSatiri>[]) {
      const g = eksikGovdesi([musteri()], [hizmet(bosTutar)], [odeme(1), odeme(2, kalan)], [], BUGUN, new Map());
      expect(g.musteriler[0]?.hizmetler[0]?.eksikler).toEqual(['tutar', 'odeme_tutar']);
    }
    // Hizmet tutarı doluysa Showcase boş alacağı doldurmaz: salt-okunur kalır.
    const dolu = eksikGovdesi([musteri()], [hizmet({ tutar_kurus: 500 })], [odeme(1)], [], BUGUN, new Map());
    expect(dolu.musteriler[0]?.hizmetler[0]?.eksikler).toEqual(['odeme_tutar']);
  });

  it('etkin alan adında boş ya da geçersiz tanımlayıcı `tanimlayici` eksiğidir; pasif ve diğer türlerde değil', () => {
    const ikinci = kimlik('b', 2);
    const ucuncu = kimlik('b', 3);
    const g = eksikGovdesi([musteri()], [
      hizmet({ tanimlayici: null }), hizmet({ id: ikinci, tanimlayici: 'Buyuk.Harf' }),
      hizmet({ id: ucuncu, tur: 'sunucu', tanimlayici: null }), hizmet({ id: kimlik('b', 4), tanimlayici: null, aktif: 0 }),
    ], [], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler.map((h) => [h.hizmetId, h.eksikler])).toEqual([
      [HIZMET, ['tanimlayici']], [ikinci, ['tanimlayici']],
    ]);
    expect(g.sayilar).toMatchObject({ yazilabilir: 2, saltOkunur: 0 });
  });

  it('ilişki yalnız aktif müşteride ya da etkin hizmeti olanda istenir', () => {
    const pasif = kimlik('a', 2);
    const hizmetli = kimlik('a', 3);
    const g = eksikGovdesi([
      musteri({ iliski: null }), musteri({ id: pasif, durum: 'pasif', iliski: null }),
      musteri({ id: hizmetli, durum: 'pasif', iliski: null }),
    ], [hizmet({ id: kimlik('b', 2), musteri_id: hizmetli }), hizmet({ id: kimlik('b', 3), musteri_id: pasif, aktif: 0 })],
    [], [], BUGUN, new Map());
    expect(g.musteriler.map((m) => [m.musteriId, m.eksikler])).toEqual([[MUSTERI, ['iliski']], [hizmetli, ['iliski']]]);
  });

  it('hizmetin kendi para birimini tutar boşken de döner', () => {
    const g = eksikGovdesi([musteri()], [hizmet({ tutar_kurus: null, para_birimi: 'EUR' })], [], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler[0]).toMatchObject({ tutar: null, paraBirimi: 'EUR', eksikler: ['tutar'] });
  });

  it('reddedilmemiş tekliflerin boş alanlarını salt okunur döner', () => {
    const g = eksikGovdesi([musteri()], [], [], [
      teklif(1), teklif(2, { durum: 'kabul', toplam_kurus: 0 }), teklif(3, { durum: 'taslak', gecerlilik: '2025-01-01' }),
      teklif(4, { durum: 'red' }), teklif(5, { toplam_kurus: 0, gecerlilik: '2025-01-01' }),
    ], BUGUN, new Map());
    expect(g.musteriler[0]?.teklifler).toMatchObject([
      { teklifId: kimlik('d', 1), toplam: null, gecerlilik: null, eksikler: ['teklif_toplam', 'teklif_gecerlilik'] },
      { teklifId: kimlik('d', 2), toplam: { kurus: 0, paraBirimi: 'EUR' }, eksikler: ['teklif_gecerlilik'] },
      { teklifId: kimlik('d', 3), gecerlilik: '2025-01-01', eksikler: ['teklif_toplam'] },
    ]);
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 4, yazilabilir: 0, saltOkunur: 4 });
  });

  it('silinen satırları, arşivli müşterileri ve eksiği olmayan müşterileri dışarıda bırakır', () => {
    const arsivli = kimlik('a', 2);
    const silinen = kimlik('a', 3);
    const temiz = kimlik('a', 4);
    const g = eksikGovdesi([
      musteri(), musteri({ id: arsivli, arsiv_at: 0, iliski: null }), musteri({ id: silinen, silindi_at: 0, iliski: null }),
      musteri({ id: temiz }),
    ], [
      hizmet({ saglayici: null }), hizmet({ id: kimlik('b', 2), saglayici: null, silindi_at: 0 }),
      hizmet({ id: kimlik('b', 3), musteri_id: arsivli, saglayici: null }),
      hizmet({ id: kimlik('b', 4), musteri_id: silinen, saglayici: null }), hizmet({ id: kimlik('b', 5), musteri_id: temiz }),
    ], [odeme(1, { silindi_at: 0 })], [
      teklif(1, { silindi_at: 0 }), teklif(2, { musteri_id: arsivli }), teklif(3, { musteri_id: silinen }),
    ], BUGUN, new Map([[temiz, 71]]));
    expect(g.musteriler.map((m) => m.musteriId)).toEqual([MUSTERI]);
    expect(g.musteriler[0]).toMatchObject({ hizmetler: [{ hizmetId: HIZMET, eksikler: ['saglayici'] }], teklifler: [], acikKartId: null });
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 1, yazilabilir: 1, saltOkunur: 0 });
  });

  it('müşteri ve hizmet revizyonu gereken alanların yazılabilirliğini sayar', () => {
    const eski = kimlik('a', 2);
    const g = eksikGovdesi([musteri({ iliski: null }), musteri({ id: eski, iliski: null, revizyon: null })], [
      hizmet({ saglayici: null, revizyon: null }), hizmet({ id: kimlik('b', 2), musteri_id: eski, saglayici: null }),
    ], [], [], BUGUN, new Map());
    expect(g.musteriler).toMatchObject([
      { yazilabilir: true, hizmetler: [{ yazilabilir: false }] },
      { yazilabilir: false, hizmetler: [{ yazilabilir: false }] },
    ]);
    expect(g.sayilar).toEqual({ musteri: 2, toplam: 4, yazilabilir: 1, saltOkunur: 3 });
  });

  it('üç sözleşme sınırını ayrı uygular ve kırpılan alanları sayaçlarda tutar', () => {
    const musteriler = Array.from({ length: EKSIK_MUSTERI_AZAMI + 1 }, (_, i) => musteri({ id: kimlik('a', i + 1), iliski: null }));
    const hizmetler = Array.from({ length: EKSIK_HIZMET_AZAMI + 1 }, (_, i) => hizmet({ id: kimlik('b', i + 1), saglayici: null }));
    const teklifler = Array.from({ length: EKSIK_TEKLIF_AZAMI + 1 }, (_, i) => teklif(i + 1));
    const g = eksikGovdesi(musteriler, hizmetler, [], teklifler, BUGUN, new Map());
    expect(g.musteriler).toHaveLength(EKSIK_MUSTERI_AZAMI);
    expect(g.musteriler[0]?.hizmetler).toHaveLength(EKSIK_HIZMET_AZAMI);
    expect(g.musteriler[0]?.teklifler).toHaveLength(EKSIK_TEKLIF_AZAMI);
    const yazilabilir = musteriler.length + hizmetler.length;
    const saltOkunur = teklifler.length * 2;
    expect(g.sayilar).toEqual({ musteri: musteriler.length, toplam: yazilabilir + saltOkunur, yazilabilir, saltOkunur });
    expect(g.kirpildi).toBe(true);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ gizli: false, durum: 'guncel', kesitAt: 1, ...g }).success).toBe(true);
  });
});

describe('eksik gövdesi: durum, açık alacaklar ve teklif düzeltme', () => {
  it('müşteri durumunu döner; tanınmayan durum null', () => {
    const ikinci = kimlik('a', 2);
    const g = eksikGovdesi([musteri({ iliski: null, durum: 'tamamlandi' }), musteri({ id: ikinci, iliski: null, durum: 'arsiv' })],
      [hizmet({ musteri_id: ikinci, id: kimlik('b', 2) }), hizmet()], [], [], BUGUN, new Map());
    expect(g.musteriler.map((m) => m.durum)).toEqual(['tamamlandi', null]);
  });

  it('pasif hizmetin açık alacaklarını vadeye göre ve silme kurallarıyla listeler', () => {
    const p = { aktif: 0, revizyon: 2 };
    const g = eksikGovdesi([musteri()], [hizmet({ aktif: 0 })], [
      odeme(1, { ...p, vade: '2027-03-01', tutar_kurus: 1500, tur: 'hizmet' }),
      odeme(2, { ...p, vade: '2027-01-01', durum: 'gecikti', fatura_id: kimlik('e', 1) }),
      odeme(3, { ...p, vade: '2027-02-01', teklif_id: kimlik('d', 1) }),
      odeme(4, { ...p, vade: '2027-04-01', revizyon: null }),
      odeme(5, { ...p, vade: '2027-05-01', tur: 'bakim' }),
      odeme(6, { ...p, vade: '2027-06-01' }),
      odeme(7, { ...p, hizmet_id: null, bolunen_id: kimlik('c', 6), durum: 'odendi' }),
    ], [], BUGUN, new Map());
    const h = g.musteriler[0]?.hizmetler[0];
    expect(h?.eksikler).toEqual(['pasif_acik_odeme']);
    expect(h?.acikOdemeler.map((o) => [o.odemeId, o.yazilabilir])).toEqual([
      [kimlik('c', 2), false], [kimlik('c', 3), false], [kimlik('c', 1), true], [kimlik('c', 4), false],
      [kimlik('c', 5), true], [kimlik('c', 6), false],
    ]);
    expect(h?.acikOdemeler[0]).toMatchObject({ durum: 'gecikti', faturali: true, tutar: null, tur: 'diger' });
    expect(h?.acikOdemeler[2]).toMatchObject({ vade: '2027-03-01', tutar: { kurus: 1500, paraBirimi: 'USD' }, tur: 'hizmet' });
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 1, yazilabilir: 1, saltOkunur: 0 });
  });

  it('etkin hizmette bakım alacağı silinemez', () => {
    const g = eksikGovdesi([musteri()], [hizmet({ saglayici: null })], [odeme(1, { revizyon: 1, tur: 'bakim', tutar_kurus: 5 }),
      odeme(2, { revizyon: 1, tur: 'hizmet', tutar_kurus: 5 })], [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler[0]?.acikOdemeler.map((o) => o.yazilabilir)).toEqual([false, true]);
  });

  it('revizyonlu teklif yazılabilir sayılır, para birimini toplam boşken de döner', () => {
    const g = eksikGovdesi([musteri()], [], [], [teklif(1, { revizyon: 1 }), teklif(2, { gecerlilik: '2027-01-01' })], BUGUN, new Map());
    expect(g.musteriler[0]?.teklifler).toMatchObject([
      { paraBirimi: 'EUR', yazilabilir: true, eksikler: ['teklif_toplam', 'teklif_gecerlilik'] },
      { paraBirimi: 'EUR', yazilabilir: false, eksikler: ['teklif_toplam'] },
    ]);
    expect(g.sayilar).toEqual({ musteri: 1, toplam: 3, yazilabilir: 2, saltOkunur: 1 });
  });

  it('hizmet başına alacak sınırını uygular ve kırpıldı işaretler', () => {
    const odemeler = Array.from({ length: EKSIK_ODEME_AZAMI + 1 }, (_, i) => odeme(i + 1, { revizyon: 1 }));
    const g = eksikGovdesi([musteri()], [hizmet({ aktif: 0 })], odemeler, [], BUGUN, new Map());
    expect(g.musteriler[0]?.hizmetler[0]?.acikOdemeler).toHaveLength(EKSIK_ODEME_AZAMI);
    expect(g.kirpildi).toBe(true);
    expect(MusteriEksiklerSonucuSemasi.safeParse({ gizli: false, durum: 'guncel', kesitAt: 1, ...g }).success).toBe(true);
  });
});

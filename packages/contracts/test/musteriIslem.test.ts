import { describe, expect, it } from 'vitest';
import {
  KISISEL_METOTLAR, MetodSemasi, MUSTERI_ISLEM_METOTLARI, MUSTERI_ISLEM_SEMALARI, MusteriEksikIslemAcParamsSemasi,
  ONERI_HATA_KODLARI, OdemeOdendiVerisiSemasi, OdemeSilmeVerisiSemasi, OneriKartiSemasi, OneriListeSonucuSemasi,
  ProjeTaksidiVerisiSemasi, TeklifDuzeltmeVerisiSemasi,
} from '../src/index.js';

const O = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';

describe('musteri.eksikIslemAc', () => {
  it('metot kayıtlı ve kişisel değil', () => {
    expect(MUSTERI_ISLEM_METOTLARI).toEqual(['musteri.eksikIslemAc']);
    for (const m of MUSTERI_ISLEM_METOTLARI) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(false);
    }
    expect(MUSTERI_ISLEM_SEMALARI['musteri.eksikIslemAc'].sonuc.safeParse({ oneriId: 2 }).success).toBe(true);
    expect(MUSTERI_ISLEM_SEMALARI['musteri.eksikIslemAc'].sonuc.safeParse({ oneriId: 0 }).success).toBe(false);
  });

  it('ödeme silme: sebep kırpılmış 3–500 karakter', () => {
    const p = { tur: 'odeme_silme', odemeId: O, sebep: 'Yanlış kayıt' };
    expect(MusteriEksikIslemAcParamsSemasi.safeParse(p).success).toBe(true);
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, sebep: '  ab  ' }).success).toBe(false);
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, sebep: 'x'.repeat(501) }).success).toBe(false);
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, odemeId: 'x' }).success).toBe(false);
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, teklifId: T }).success).toBe(false);
  });

  it('teklif düzeltme: set boş olamaz, tutar ≥ 1, geçerlilik null olabilir', () => {
    const p = { tur: 'teklif_duzeltme', teklifId: T, set: { toplamKurus: 100 } };
    expect(MusteriEksikIslemAcParamsSemasi.safeParse(p).success).toBe(true);
    for (const set of [{ gecerlilik: null }, { paraBirimi: 'USD', durum: 'kabul' }, { gecerlilik: '2027-01-31' }]) {
      expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, set }).success, JSON.stringify(set)).toBe(true);
    }
    for (const set of [{}, { toplamKurus: undefined }, { toplamKurus: 0 }, { toplamKurus: 1.5 }, { paraBirimi: 'GBP' },
      { durum: 'iptal' }, { baslik: 'x' }]) {
      expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, set }).success, JSON.stringify(set)).toBe(false);
    }
  });
});

describe('proje taksidi ve ödeme kapatma işlemleri', () => {
  const taksit = (anahtar: string, tutarKurus: number) => ({ anahtar, tutarKurus, vade: '2026-03-01', aciklama: null });
  const P = { tur: 'proje_taksidi', teklifId: T, toplamKurus: 300, taksitler: [taksit('t1', 100), taksit('t2', 200)] };

  it('proje taksidi: toplam eşit, anahtar tekil ve biçimli, 1..36 taksit', () => {
    expect(MusteriEksikIslemAcParamsSemasi.safeParse(P).success).toBe(true);
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...P, taksitler: [{ ...taksit('t1', 300), aciklama: 'Peşinat' }] }).success).toBe(true);
    const otuzAlti = Array.from({ length: 36 }, (_, i) => taksit(`t${i}`, 1));
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...P, toplamKurus: 36, taksitler: otuzAlti }).success).toBe(true);
    const hatalar = [
      { toplamKurus: 301 },
      { taksitler: [taksit('t1', 100), taksit('t1', 200)] },
      { taksitler: [] },
      { toplamKurus: 37, taksitler: [...otuzAlti, taksit('fazla', 1)] },
      { taksitler: [taksit('T1', 100), taksit('t2', 200)] },
      { taksitler: [taksit('-t', 100), taksit('t2', 200)] },
      { taksitler: [taksit('t1', 0), taksit('t2', 300)] },
      { taksitler: [taksit('t1', 100.5), taksit('t2', 199.5)] },
      { taksitler: [{ ...taksit('t1', 100), vade: '2026-3-1' }, taksit('t2', 200)] },
      { taksitler: [{ ...taksit('t1', 100), aciklama: 'x'.repeat(501) }, taksit('t2', 200)] },
      { taksitler: [{ ...taksit('t1', 100), ek: 1 }, taksit('t2', 200)] },
      { teklifId: 'x' },
    ];
    for (const h of hatalar) {
      expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...P, ...h }).success, JSON.stringify(h).slice(0, 80)).toBe(false);
    }
    const r = MusteriEksikIslemAcParamsSemasi.safeParse({ ...P, toplamKurus: 999 });
    expect(r.error?.issues.map((i) => i.path)).toEqual([['taksitler']]);
  });

  it('ödeme kapatma: tarih FinansTarih, dekont kırpılmış 1–200 ya da null', () => {
    const p = { tur: 'odeme_odendi', odemeId: O, tarih: '2026-01-15', dekont: null };
    expect(MusteriEksikIslemAcParamsSemasi.safeParse(p).success).toBe(true);
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, dekont: 'EFT 123' }).success).toBe(true);
    for (const h of [{ dekont: '   ' }, { dekont: 'x'.repeat(201) }, { tarih: '15.01.2026' }, { odemeId: 'x' }, { sebep: 'x' }]) {
      expect(MusteriEksikIslemAcParamsSemasi.safeParse({ ...p, ...h }).success, JSON.stringify(h)).toBe(false);
    }
    expect(MusteriEksikIslemAcParamsSemasi.safeParse({ tur: 'odeme_odendi', odemeId: O, tarih: '2026-01-15' }).success).toBe(false);
  });

  it('kart verileri: eylem sabit, açılış anlığı denetlenir, toplam kuralı kartta da geçerli', () => {
    const veri = { ...P, eylem: 'showcase_proje_taksidi', acilis: { revizyon: 1, baslik: 'Site', toplamKurus: 300, paraBirimi: 'TRY' } };
    expect(ProjeTaksidiVerisiSemasi.safeParse(veri).success).toBe(true);
    expect(ProjeTaksidiVerisiSemasi.safeParse({ ...veri, toplamKurus: 1 }).success).toBe(false);
    expect(ProjeTaksidiVerisiSemasi.safeParse({ ...veri, eylem: 'showcase_odeme_odendi' }).success).toBe(false);
    const odendi = {
      tur: 'odeme_odendi', eylem: 'showcase_odeme_odendi', odemeId: O, tarih: '2026-01-15', dekont: 'EFT',
      acilis: { revizyon: 0, aciklama: 'Taksit 1', tutarKurus: 100, paraBirimi: 'TRY' },
    };
    expect(OdemeOdendiVerisiSemasi.safeParse(odendi).success).toBe(true);
    expect(OdemeOdendiVerisiSemasi.safeParse({ ...odendi, acilis: { ...odendi.acilis, ek: 1 } }).success).toBe(false);
    const kart = {
      id: 1, durum: 'acik', musteriId: null, hizmetId: null, varlik: null, kanitOzeti: 'x', bekleyenMakbuz: false, hata: null,
      olusturmaAt: 1, guncellemeAt: 1, kararAt: null,
    };
    expect(OneriKartiSemasi.safeParse({ ...kart, tur: 'proje_taksidi', veri }).success).toBe(true);
    expect(OneriKartiSemasi.safeParse({ ...kart, tur: 'odeme_odendi', veri: odendi }).success).toBe(true);
    expect(ONERI_HATA_KODLARI).toContain('crm_hiz_siniri');
  });
});

describe('işlem kartı verileri', () => {
  const KART = {
    id: 1, tur: 'odeme_silme', durum: 'acik', musteriId: null, hizmetId: null, varlik: null,
    veri: { tur: 'odeme_silme', eylem: 'showcase_odeme_silme', odemeId: O, sebep: 'Mükerrer alacak' },
    kanitOzeti: 'x', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null,
  };

  it('kart verisi türe göre ayrışır; eylem sabit', () => {
    expect(OneriKartiSemasi.safeParse(KART).success).toBe(true);
    expect(OdemeSilmeVerisiSemasi.safeParse({ ...KART.veri, eylem: 'showcase_teklif_duzeltme' }).success).toBe(false);
    const teklif = { tur: 'teklif_duzeltme', eylem: 'showcase_teklif_duzeltme', teklifId: T, set: { durum: 'red' } };
    expect(TeklifDuzeltmeVerisiSemasi.safeParse(teklif).success).toBe(true);
    expect(OneriKartiSemasi.safeParse({ ...KART, tur: 'teklif_duzeltme', veri: teklif }).success).toBe(true);
    expect(TeklifDuzeltmeVerisiSemasi.safeParse({ ...teklif, set: {} }).success).toBe(false);
    expect(OneriKartiSemasi.safeParse({ ...KART, veri: { ...KART.veri, ek: 1 } }).success).toBe(false);
  });

  it('açılış anlığı isteğe bağlı; varsa şekli denetlenir', () => {
    expect(OdemeSilmeVerisiSemasi.safeParse({ ...KART.veri, acilis: { revizyon: 3, aciklama: 'Bakım 2026' } }).success).toBe(true);
    expect(OdemeSilmeVerisiSemasi.safeParse({ ...KART.veri, acilis: { revizyon: -1, aciklama: 'x' } }).success).toBe(false);
    const teklif = { tur: 'teklif_duzeltme', eylem: 'showcase_teklif_duzeltme', teklifId: T, set: { durum: 'red' } };
    const acilis = { revizyon: 2, baslik: 'Site', durum: 'gonderildi', toplamKurus: null, paraBirimi: 'TRY', gecerlilik: null };
    expect(TeklifDuzeltmeVerisiSemasi.safeParse({ ...teklif, acilis }).success).toBe(true);
    expect(TeklifDuzeltmeVerisiSemasi.safeParse({ ...teklif, acilis: { ...acilis, ek: 1 } }).success).toBe(false);
  });

  it('açık sayılarında yeni türler varsayılan 0', () => {
    const r = OneriListeSonucuSemasi.parse({
      gizli: false, kartlar: [], acikSayilari: {
        kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0,
      },
    });
    expect(r.acikSayilari.odeme_silme).toBe(0);
    expect(r.acikSayilari.teklif_duzeltme).toBe(0);
    expect(r.acikSayilari.proje_taksidi).toBe(0);
    expect(r.acikSayilari.odeme_odendi).toBe(0);
  });
});

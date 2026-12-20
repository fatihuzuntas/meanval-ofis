import { describe, expect, it } from 'vitest';
import {
  KesifSicilSemasi, KISISEL_METOTLAR, MetodSemasi, MUSTERI_BAGI_METOTLARI, MUSTERI_EKSIK_METOTLARI, MUSTERI_BAGI_SEMALARI, MusteriBagiSemasi,
  ONERI_METOTLARI, ONERI_SEMALARI, OneriGuncellendiOlaySemasi, OneriKartiSemasi, OlaySemasi,
} from '../src/index.js';

const KART = {
  id: 1, tur: 'kesif_farki', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'ornek.com',
  veri: {
    tur: 'kesif_farki', altTur: 'bitis_ileri', eylem: 'bilgi', alan: 'ornek.com', fqdn: null, oncekiGun: '2027-01-01',
    yeniGun: '2028-01-01', kayitGun: null, kaynak: 'whois', dogrulamaAt: 1, oncekiDeger: null, yeniDeger: null,
  },
  kanitOzeti: 'x', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null,
};

describe('müşteri bağı ve Onay kutusu sözleşmeleri', () => {
  it('metotlar kayıtlı, kişisel sayılmaz; olay türü tanınır', () => {
    expect(MUSTERI_BAGI_METOTLARI).toEqual(['musteri.baglar', 'musteri.bagEkle', 'musteri.bagKarar', 'musteri.bagSil']);
    expect(ONERI_METOTLARI).toEqual(['oneri.liste', 'oneri.onizle', 'oneri.uygula', 'oneri.reddet', 'oneri.makbuzAl']);
    for (const m of [...MUSTERI_BAGI_METOTLARI, ...ONERI_METOTLARI]) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(false);
    }
    expect(OlaySemasi.safeParse({ type: 'oneri.guncellendi', ts: 1, acikAdedi: 1 }).success).toBe(true);
  });

  it('olay yükü yalnız sayı taşır', () => {
    const olay = { type: 'oneri.guncellendi', ts: 1, acikAdedi: 1, kesifFarkiAdedi: 1, sahiplikAdedi: 0, bagAdedi: 0 };
    expect(OneriGuncellendiOlaySemasi.safeParse(olay).success).toBe(true);
    expect(OneriGuncellendiOlaySemasi.safeParse({ ...olay, alan: 'ornek.com' }).success).toBe(false);
  });

  it('kart verisi türe göre ayrışır; katı', () => {
    expect(OneriKartiSemasi.safeParse(KART).success).toBe(true);
    expect(OneriKartiSemasi.safeParse({ ...KART, veri: { ...KART.veri, tur: 'bag_onerisi' } }).success).toBe(false);
    expect(OneriKartiSemasi.safeParse({ ...KART, ek: 1 }).success).toBe(false);
    expect(OneriKartiSemasi.safeParse({ ...KART, veri: { ...KART.veri, altTur: 'bilinmeyen' } }).success).toBe(false);
  });

  it('kayıt düzeltme kartı müşteri başına tek veri taşır; eksikler metotları kişisel değil', () => {
    const veri = {
      tur: 'kayit_duzeltme', eylem: 'showcase_kayit_duzeltme',
      musteri: { mod: 'mevcut', musteriId: '11111111-1111-4111-8111-111111111111' },
      guncellemeler: [{ hizmetId: '22222222-2222-4222-8222-222222222222', set: { odeyen: 'biz', yansitma: 'ayri' } }],
      yeniHizmetler: [],
    };
    const kart = { ...KART, tur: 'kayit_duzeltme', varlik: null, veri };
    expect(OneriKartiSemasi.safeParse(kart).success).toBe(true);
    expect(OneriKartiSemasi.safeParse({ ...kart, veri: { ...veri, guncellemeler: [] } }).success).toBe(false);
    expect(OneriKartiSemasi.safeParse({ ...kart, veri: { ...veri, tur: 'kesif_farki' } }).success).toBe(false);
    for (const m of MUSTERI_EKSIK_METOTLARI) expect(KISISEL_METOTLAR.has(m), m).toBe(false);
  });

  it('params katı; uygula onayı isteğe bağlı ama biçimli', () => {
    expect(ONERI_SEMALARI['oneri.liste'].params.safeParse({ tur: 'bag_onerisi', kapsam: 'kapali' }).success).toBe(true);
    expect(ONERI_SEMALARI['oneri.liste'].params.safeParse({ kapsam: 'hepsi' }).success).toBe(false);
    expect(ONERI_SEMALARI['oneri.uygula'].params.safeParse({ oneriId: 1 }).success).toBe(true);
    expect(ONERI_SEMALARI['oneri.uygula'].params.safeParse({ oneriId: 1, onayId: 'x', hash: 'y' }).success).toBe(false);
    expect(MUSTERI_BAGI_SEMALARI['musteri.bagEkle'].params.safeParse({
      musteriId: '11111111-1111-4111-8111-111111111111', tur: 'klasor', deger: '/x',
    }).success).toBe(true);
    expect(MUSTERI_BAGI_SEMALARI['musteri.bagKarar'].params.safeParse({ bagId: 1, karar: 'oneri' }).success).toBe(false);
  });

  it('bağ gösterimi zorunlu, tür kümesi sabit', () => {
    const bag = {
      id: 1, musteriId: '11111111-1111-4111-8111-111111111111', tur: 'fqdn', deger: 'ornek.com', durum: 'onayli', kaynak: 'elle',
      olusturmaAt: 1, kararAt: 1, gosterim: { ad: null, canliDurum: null, bitisGun: '2027-01-01' },
    };
    expect(MusteriBagiSemasi.safeParse(bag).success).toBe(true);
    expect(MusteriBagiSemasi.safeParse({ ...bag, tur: 'eposta' }).success).toBe(false);
  });

  it('keşif sicil kaynağı whois kabul eder', () => {
    const sicil = {
      durum: 'tamam', kaynak: 'whois', bitis: null, bitisGun: null, kalanGun: null, kayitSirketi: null, dogrulamaAt: null,
      sonDenemeAt: null, hata: null, bayat: false,
    };
    expect(KesifSicilSemasi.safeParse(sicil).success).toBe(true);
    expect(KesifSicilSemasi.safeParse({ ...sicil, kaynak: 'tls' }).success).toBe(false);
  });
});

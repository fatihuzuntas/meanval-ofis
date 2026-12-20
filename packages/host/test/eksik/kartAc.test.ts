// Eksikler düzeltme kartı açılışı: müşteri başına tek kart, dedupe, yansımadan ön kontroller ve RPC kapısı.
import { MusteriEksikKartAcParamsSemasi, type MusteriEksikKartAcParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { acikEksikKartlari, EksikKartServisi } from '../../src/eksik/kartAc.js';
import { eksikKartMetoduKaydet } from '../../src/eksik/kartRpc.js';
import { IpcHatasi, type IstekBaglami, type Isleyici } from '../../src/ipc/tipler.js';
import { AN, dbKur, H1, H2, hizmetEkle, M1, M2, musteriEkle, servisKur, type ServisKurulumu } from '../oneri/ortak.js';

let db: Db;
let k: ServisKurulumu;
let an: number;
let servis: EksikKartServisi;
beforeEach(() => {
  db = dbKur();
  musteriEkle(db, M1);
  hizmetEkle(db, { id: H1, musteri: M1, odeyen: 'bilinmiyor', hesapSahibi: 'bilinmiyor', yansitma: 'dogrulanacak' });
  k = servisKur(db);
  an = AN;
  servis = new EksikKartServisi(db, k.servis, () => an++);
});
afterEach(() => { db.kapat(); });

const params = (p: unknown): MusteriEksikKartAcParams => MusteriEksikKartAcParamsSemasi.parse(p);
const MEVCUT = params({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: { odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri' } }], yeniHizmetler: [] });
const YENI_HIZMET = {
  tur: 'alan_adi', etiket: null, tanimlayici: 'yeni.test', saglayici: null, donemBaslangic: null, donemBitis: '2027-06-01', donemYil: 1,
  tutarKurus: 50_000, paraBirimi: 'TRY', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri',
};

function kod(fn: () => unknown): string {
  try {
    fn();
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

function odemeEkle(id: string, hizmet: string, durum = 'bekliyor', tutar: number | null = null): void {
  db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, tutar_kurus, nesil, cekildi_at, revizyon)
    VALUES (?, ?, ?, 'x', ?, '2027-03-01', 'TRY', ?, 1, 1, 1)`, id, M1, hizmet, durum, tutar);
}

describe('eksik kartı açılışı', () => {
  it('mevcut müşteriye kart: anahtar, müşteri bağı, veri ve yalnız sayı taşıyan olay', () => {
    const { oneriId } = servis.kartAc(MEVCUT);
    const s = k.servis.satir(oneriId);
    expect(s?.dedupe_key).toBe(`eksik:m:${M1}:${AN.toString(36)}`);
    const kart = k.servis.kart(oneriId);
    expect(kart).toMatchObject({ tur: 'kayit_duzeltme', durum: 'acik', musteriId: M1, hizmetId: null, varlik: 'Ornek' });
    expect(kart.veri).toMatchObject({ tur: 'kayit_duzeltme', eylem: 'showcase_kayit_duzeltme', musteri: { mod: 'mevcut' } });
    expect(k.servis.liste({ yalnizSayilar: true }).acikSayilari.kayit_duzeltme).toBe(1);
    expect(k.olaylar.at(-1)).toMatchObject({ type: 'oneri.guncellendi', acikAdedi: 1 });
    expect(JSON.stringify(k.olaylar)).not.toContain('Ornek');
    expect(acikEksikKartlari(db)).toEqual(new Map([[M1, oneriId]]));
  });

  it('aynı müşteriye ikinci kart öncekini geçersiz yapar; uçuştaki kart varken açılmaz', () => {
    const ilk = servis.kartAc(MEVCUT).oneriId;
    const ikinci = servis.kartAc(MEVCUT).oneriId;
    expect(ikinci).not.toBe(ilk);
    expect(k.servis.satir(ilk)?.durum).toBe('gecersiz');
    expect(acikEksikKartlari(db).get(M1)).toBe(ikinci);
    db.run("UPDATE musteri_oneri SET durum = 'uygulaniyor', bekleyen_makbuz = 1 WHERE id = ?", ikinci);
    expect(kod(() => servis.kartAc(MEVCUT))).toBe('makbuz_bekliyor');
    expect(k.servis.satir(ikinci)?.durum).toBe('uygulaniyor');
  });

  it('yeni müşteri kartı müşterisiz açılır ve slug anahtarı taşır', () => {
    const p = params({ musteri: { mod: 'yeni', ad: 'Yeni Firma', sirket: null, slug: 'yeni-firma', iliski: 'dogrudan' }, guncellemeler: [], yeniHizmetler: [YENI_HIZMET] });
    const { oneriId } = servis.kartAc(p);
    expect(k.servis.satir(oneriId)).toMatchObject({ musteri_id: null, varlik: 'Yeni Firma', dedupe_key: `eksik:y:yeni-firma:${AN.toString(36)}` });
    expect(acikEksikKartlari(db).size).toBe(0);
    db.run("UPDATE musteri_yansima SET slug = 'yeni-firma' WHERE id = ?", M1);
    expect(kod(() => servis.kartAc(p))).toBe('girdi_gecersiz');
  });

  it('birleşik satır sahiplik kuralını bozan güncelleme reddedilir', () => {
    // Yansımada odeyen=bilinmiyor/yansitma=dogrulanacak; yalnız odeyen=musteri birleşikte "yok" ister.
    const p = params({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: { odeyen: 'musteri' } }], yeniHizmetler: [] });
    expect(kod(() => servis.kartAc(p))).toBe('girdi_gecersiz');
    expect(k.servis.liste().kartlar).toEqual([]);
  });

  it('açık alacaklı hizmet yansıtılmayan kipe alınamaz', () => {
    odemeEkle('55555555-5555-4555-8555-555555555555', H1);
    const p = params({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: { odeyen: 'musteri', hesapSahibi: 'musteri', yansitma: 'yok' } }], yeniHizmetler: [] });
    expect(kod(() => servis.kartAc(p))).toBe('girdi_gecersiz');
    db.run("UPDATE odeme_yansima SET durum = 'odendi'");
    expect(kod(() => servis.kartAc(p))).toBe('basarili');
  });

  it('arşivli müşteri, yansımada olmayan müşteri ve değişmeyen alanlar reddedilir', () => {
    db.run('UPDATE musteri_yansima SET arsiv_at = 1 WHERE id = ?', M1);
    expect(kod(() => servis.kartAc(MEVCUT))).toBe('girdi_gecersiz');
    db.run('UPDATE musteri_yansima SET arsiv_at = NULL WHERE id = ?', M1);
    expect(kod(() => servis.kartAc(params({ ...MEVCUT, musteri: { mod: 'mevcut', musteriId: M2 } })))).toBe('musteri_yok');
    const ayni = params({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: { yansitma: 'dogrulanacak' } }], yeniHizmetler: [] });
    expect(kod(() => servis.kartAc(ayni))).toBe('girdi_gecersiz');
  });

  it('başka müşterinin hizmeti güncellenemez', () => {
    musteriEkle(db, M2);
    hizmetEkle(db, { id: H2, musteri: M2 });
    const p = params({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H2, set: { saglayici: 'X' } }], yeniHizmetler: [] });
    expect(kod(() => servis.kartAc(p))).toBe('girdi_gecersiz');
  });

  it('etkin, ödeme açan alan adıyla çakışan yeni hizmet reddedilir', () => {
    hizmetEkle(db, { id: H2, musteri: M1, tanimlayici: 'yeni.test', odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri' });
    const p = params({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [], yeniHizmetler: [YENI_HIZMET] });
    expect(kod(() => servis.kartAc(p))).toBe('girdi_gecersiz');
    // Çakışan satırı aynı kartta pasife almak çakışmayı kaldırır.
    const pasif = params({ ...p, guncellemeler: [{ hizmetId: H2, set: { aktif: false } }] });
    expect(kod(() => servis.kartAc(pasif))).toBe('basarili');
  });

  it('RPC: geçersiz girdi `gecersiz_istek`, kayıt modunda `kayit_modu`, sonuç yalnız kimlik', () => {
    const metotlar = new Map<string, Isleyici>();
    const sunucu = { kayitModu: { acik: false }, metotKaydet: (ad: string, i: Isleyici) => { metotlar.set(ad, i); } };
    eksikKartMetoduKaydet(sunucu, servis);
    const cagir = metotlar.get('musteri.eksikKartAc');
    if (cagir === undefined) throw new Error('metot kayıtlı değil');
    const baglam = {} as IstekBaglami;
    expect(kod(() => cagir({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [], yeniHizmetler: [] }, baglam))).toBe('gecersiz_istek');
    sunucu.kayitModu.acik = true;
    expect(kod(() => cagir(MEVCUT, baglam))).toBe('kayit_modu');
    sunucu.kayitModu.acik = false;
    expect(Object.keys(cagir(MEVCUT, baglam) as object)).toEqual(['oneriId']);
  });
});

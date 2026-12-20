import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FiyatMetodu, KalibrasyonTaslagi } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { fiyatMetotlariKaydet } from '../../src/fiyat/rpc.js';
import { FiyatServisi } from '../../src/fiyat/servis.js';
import { IpcHatasi, type IstekBaglami, type Isleyici, type MetotSecenekleri } from '../../src/ipc/tipler.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { dbKur } from '../musteri/ortak.js';
import { testKalibrasyonu } from './ortak.js';

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

function kur(kayitModu = false, onDolgu?: () => KalibrasyonTaslagi | undefined) {
  const kayitlar = new Map<FiyatMetodu, { isleyici: Isleyici; secenek: MetotSecenekleri | undefined }>();
  const sunucu = { kayitModu: { acik: kayitModu }, metotKaydet: (ad: FiyatMetodu, isleyici: Isleyici, secenek?: MetotSecenekleri) => {
    kayitlar.set(ad, { isleyici, secenek });
  } };
  fiyatMetotlariKaydet(sunucu, new FiyatServisi(new MusteriDepo(db), () => true, () => 1), undefined, onDolgu);
  const cagir = async (ad: FiyatMetodu, params: unknown): Promise<unknown> => {
    const k = kayitlar.get(ad);
    if (!k?.secenek?.sonuc) throw new Error('RPC kayıtlı değil');
    return k.secenek.sonuc.sema.parse(await k.isleyici(params, baglam));
  };
  return { kayitlar, cagir };
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  throw new Error('hata beklendi');
}

describe('fiyat RPC', () => {
  it('yedi metodu yalnız ui rolüyle ve serbest metinsiz sonuç sözleşmesiyle kaydeder', () => {
    const { kayitlar } = kur();
    expect([...kayitlar].every(([, k]) => k.secenek?.sonuc?.modGecisindeRet === true)).toBe(true);
    expect([...kayitlar].map(([ad, k]) => [ad, k.secenek?.roller, k.secenek?.sonuc?.adIcermez])).toEqual([
      ['fiyat.durum', ['ui'], true], ['fiyat.kalibrasyonAl', ['ui'], true], ['fiyat.kalibrasyonKaydet', ['ui'], true],
      ['fiyat.katalogOner', ['ui'], true], ['fiyat.katalogOnayla', ['ui'], true], ['fiyat.hesapla', ['ui'], true],
      ['fiyat.kararlar', ['ui'], true],
    ]);
  });

  it('kalibrasyon → öneri → onay → hesap; katı parametreler ve hata kodları', async () => {
    const { cagir } = kur();
    expect(await cagir('fiyat.durum', undefined)).toMatchObject({ kalibrasyon: 'yok' });
    expect(await hataKodu(cagir('fiyat.katalogOner', {}))).toBe('kalibrasyon_eksik');
    expect(await cagir('fiyat.kalibrasyonKaydet', { girdi: testKalibrasyonu() })).toEqual({ eksikler: [] });
    expect(await cagir('fiyat.kalibrasyonAl', {})).toEqual({ girdi: testKalibrasyonu() });
    const o = await cagir('fiyat.katalogOner', {}) as { surum: number; onayId: string; hash: string };
    expect(await hataKodu(cagir('fiyat.katalogOnayla', { surum: o.surum, onayId: o.onayId, hash: 'B'.repeat(43) }))).toBe('onizleme_bayat');
    expect(await cagir('fiyat.katalogOnayla', { surum: o.surum, onayId: o.onayId, hash: o.hash })).toEqual({ etkinSurum: 1 });
    expect(await cagir('fiyat.hesapla', { kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }], acil: false }))
      .toMatchObject({ tur: 'fiyat', onerilenKurus: 800_000 });
    expect(await hataKodu(cagir('fiyat.hesapla', { kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta', saat: 3 }], acil: false })))
      .toBe('gecersiz_istek');
    expect(await hataKodu(cagir('fiyat.kalibrasyonKaydet', { girdi: { saatlikKurus: 0 } }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('fiyat.durum', { fazla: 1 }))).toBe('gecersiz_istek');
    expect(await cagir('fiyat.kararlar', { limit: 10 })).toEqual({ gizli: false, kararlar: [] });
  });

  it('kayıt modunda okuyanlar gizli ve boş, yazanlar ve hesap kayit_modu', async () => {
    const { cagir } = kur(true);
    expect(await cagir('fiyat.durum', {})).toEqual({ gizli: true, kalibrasyon: 'yok', etkinSurum: null, katalog: null });
    expect(await cagir('fiyat.kalibrasyonAl', {})).toEqual({ girdi: null });
    expect(await cagir('fiyat.kararlar', {})).toEqual({ gizli: true, kararlar: [] });
    expect(await hataKodu(cagir('fiyat.kalibrasyonKaydet', { girdi: {} }))).toBe('kayit_modu');
    expect(await hataKodu(cagir('fiyat.katalogOner', {}))).toBe('kayit_modu');
    expect(await hataKodu(cagir('fiyat.katalogOnayla', { surum: 1, onayId: '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f', hash: 'A'.repeat(43) })))
      .toBe('kayit_modu');
    expect(await hataKodu(cagir('fiyat.hesapla', { kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }], acil: false })))
      .toBe('kayit_modu');
    expect(db.get('SELECT COUNT(*) AS n FROM fiyat_kalibrasyon')).toEqual({ n: 0 });
  });

  it('ofis.yaml ön dolgusu kalibrasyonAl sonucuna eklenir; kayıt modunda gönderilmez', async () => {
    const onDolgu = (): KalibrasyonTaslagi => ({ paraBirimi: 'TRY', saatlikKurus: 150_000 });
    expect(await kur(false, onDolgu).cagir('fiyat.kalibrasyonAl', {})).toEqual({ girdi: null, onDolgu: onDolgu() });
    expect(await kur(false, () => undefined).cagir('fiyat.kalibrasyonAl', {})).toEqual({ girdi: null });
    expect(await kur(true, onDolgu).cagir('fiyat.kalibrasyonAl', {})).toEqual({ girdi: null });
  });
});

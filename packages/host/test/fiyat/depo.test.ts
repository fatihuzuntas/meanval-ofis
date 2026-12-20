import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { FiyatDepo } from '../../src/fiyat/depo.js';
import { fiyatHesapla } from '../../src/fiyat/motor.js';
import { dbKur } from '../musteri/ortak.js';
import { MUSTERI, tekKalem, testKalibrasyonu, testKatalogu } from './ortak.js';

let db: Db;
let depo: FiyatDepo;
beforeEach(() => { db = dbKur(); depo = new FiyatDepo(db); });
afterEach(() => { db.kapat(); });

const girdi = tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' });

describe('fiyat deposu', () => {
  it('eski biçimli (bant ve tarife alanı olmayan) katalog okunamaz, yok sayılır', () => {
    const eski: Record<string, unknown> = { ...testKatalogu() };
    delete eski['siteBantlari'];
    delete eski['bakimTarifesi'];
    delete eski['kdvOraniBp'];
    db.run(`INSERT INTO fiyat_katalogu(surum, durum, kaynak, para_birimi, icerik_json, icerik_ozeti, dayanak_json, olusturma_at)
      VALUES (1, 'etkin', 'kalibrasyon', 'TRY', ?, 'eski', 'null', 1)`, JSON.stringify(eski));
    expect(depo.etkin()).toBeNull();
    expect(depo.katalog(1)).toBeNull();
    expect(fiyatHesapla(girdi, depo.etkin()?.katalog ?? null, [])).toEqual({ tur: 'kalibrasyon_gerekli' });
  });

  it('katalog boş başlar; kalibrasyonsuz motor fiyat üretmez (yalnız öneri satırı varken de)', () => {
    expect(depo.etkin()).toBeNull();
    expect(depo.kalibrasyon()).toBeNull();
    expect(fiyatHesapla(girdi, depo.etkin()?.katalog ?? null, [])).toEqual({ tur: 'kalibrasyon_gerekli' });
    depo.oneriYaz({ katalog: testKatalogu(), kaynak: 'kalibrasyon', dayanak: null, approvalId: null, simdi: 1 });
    expect(depo.oneri()?.surum).toBe(1);
    expect(depo.etkin()).toBeNull();
    expect(fiyatHesapla(girdi, depo.etkin()?.katalog ?? null, [])).toEqual({ tur: 'kalibrasyon_gerekli' });
  });

  it('kalibrasyon taslağı kısmi yazılır ve okunur', () => {
    depo.kalibrasyonYaz({ paraBirimi: 'TRY', saatlikKurus: 1 }, 5);
    expect(depo.kalibrasyon()).toEqual({ paraBirimi: 'TRY', saatlikKurus: 1 });
    depo.kalibrasyonYaz(testKalibrasyonu(), 6);
    expect(depo.kalibrasyon()).toEqual(testKalibrasyonu());
    expect(() => depo.kalibrasyonYaz({ saatlikKurus: -1 }, 7)).toThrow();
  });

  it('onay tek işlemde: eski etkin emekli, öneri etkin; ret katalogu değiştirmez; içerik değişmez', () => {
    const ilk = depo.oneriYaz({ katalog: testKatalogu(), kaynak: 'kalibrasyon', dayanak: null, approvalId: null, simdi: 1 });
    expect(depo.onayla(2, 2)).toBe(false);
    expect(depo.onayla(ilk.surum, 2)).toBe(true);
    expect(depo.etkin()).toMatchObject({ surum: 1, durum: 'etkin', onayAt: 2 });
    const ikinci = depo.oneriYaz({ katalog: testKatalogu((g) => { g.saatlikKurus = 120_000; }), kaynak: 'kalibrasyon_onerisi', dayanak: {}, approvalId: null, simdi: 3 });
    expect(ikinci.surum).toBe(2);
    expect(depo.reddet(2)).toBe(true);
    expect(depo.etkin()?.surum).toBe(1);
    const ucuncu = depo.oneriYaz({ katalog: testKatalogu((g) => { g.saatlikKurus = 130_000; }), kaynak: 'kalibrasyon', dayanak: {}, approvalId: null, simdi: 4 });
    // Açık öneri varken yazılan yeni öneri eskisini reddeder (tek öneri kuralı).
    const dorduncu = depo.oneriYaz({ katalog: testKatalogu((g) => { g.saatlikKurus = 140_000; }), kaynak: 'kalibrasyon', dayanak: {}, approvalId: null, simdi: 5 });
    expect(depo.katalog(ucuncu.surum)?.durum).toBe('reddedildi');
    expect(depo.onayla(dorduncu.surum, 6)).toBe(true);
    expect(depo.katalog(1)?.durum).toBe('emekli');
    expect(depo.etkin()).toMatchObject({ surum: 4, katalog: { surum: 4, saatlikKurus: 140_000 } });
    expect(depo.katalog(1)?.katalog).toEqual({ ...testKatalogu(), surum: 1 });
    expect(depo.katalog(1)?.ozet).toBe(ilk.ozet);
  });

  it('karar akışı: aç → onayla → teklif yazıldı → müşteri sonucu; ref rastgele fk-<32 hex>', () => {
    const katalog = depo.oneriYaz({ katalog: testKatalogu(), kaynak: 'kalibrasyon', dayanak: null, approvalId: null, simdi: 1 });
    depo.onayla(katalog.surum, 1);
    const sonuc = fiyatHesapla(girdi, katalog.katalog, []);
    if (sonuc.tur !== 'fiyat') throw new Error('fiyat bekleniyordu');
    const k = depo.kararAc({ musteriId: MUSTERI, ustTeklifId: null, kapsamKaynagi: 'form', girdi, sonuc }, 10);
    const k2 = depo.kararAc({ musteriId: MUSTERI, ustTeklifId: null, kapsamKaynagi: 'form', girdi, sonuc }, 11);
    expect(k.ref).toMatch(/^fk-[0-9a-f]{32}$/);
    expect(k2.ref).not.toBe(k.ref);
    expect(k).toMatchObject({ durum: 'oneri', onerilenKurus: 800_000, onaylananKurus: null, katalogSurumu: 1, paraBirimi: 'TRY' });
    expect(depo.acikKarar(MUSTERI, { kalemler: [...girdi.kalemler], acil: false })?.ref).toBe(k2.ref);
    expect(depo.teklifYazildi(k.ref, '00000000-0000-4000-8000-00000000006e')).toBe(false);
    expect(depo.kararOnayla(k.ref, { onaylananKurus: 900_000, duzeltmeEtiketi: 'kapsam_genis' }, 12)).toBe(true);
    expect(depo.kararOnayla(k.ref, { onaylananKurus: 1, duzeltmeEtiketi: null }, 13)).toBe(false);
    expect(depo.sonucYaz(k.ref, 'kabul', 14)).toBe(false);
    expect(depo.teklifYazildi(k.ref, '00000000-0000-4000-8000-00000000006e')).toBe(true);
    expect(depo.sonucYaz(k.ref, 'kabul', 15)).toBe(true);
    expect(depo.sonucYaz(k.ref, 'kabul', 16)).toBe(false);
    expect(depo.karar(k.ref)).toMatchObject({
      durum: 'teklif_yazildi', onaylananKurus: 900_000, duzeltmeEtiketi: 'kapsam_genis', musteriSonucu: 'kabul', kararAt: 12, sonucAt: 15,
    });
    expect(depo.kararReddet(k2.ref, 17)).toBe(true);
    expect(depo.acikKarar(MUSTERI, girdi)).toBeNull();
    expect(depo.kararlar({ musteriId: MUSTERI }).map((x) => x.ref)).toEqual([k2.ref, k.ref]);
    expect(depo.kararlar({ limit: 1 })).toHaveLength(1);
  });
});

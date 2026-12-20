import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { FiyatHatasi, FiyatServisi } from '../../src/fiyat/servis.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur } from '../musteri/ortak.js';
import { AN_2026, MUSTERI, kabulKarari, tekKalem, testKalibrasyonu } from './ortak.js';

type Ham = Record<string, unknown> & { proposals: Record<string, unknown>[] };
const kesitOku = (ad: string): Ham =>
  JSON.parse(readFileSync(new URL(`../musteri/fixtures/${ad}`, import.meta.url), 'utf8')) as Ham;
const EK = '00000000-0000-4000-8000-00000000006e';
const FIXTURE_REF = 'fk-0123456789abcdef0123456789abcdef';

let db: Db;
let musteri: MusteriDepo;
let saat: number;
let servis: FiyatServisi;
beforeEach(() => {
  db = dbKur();
  musteri = new MusteriDepo(db);
  saat = AN_2026;
  servis = new FiyatServisi(musteri, () => true, () => saat);
});
afterEach(() => { db.kapat(); });

const hata = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof FiyatHatasi) return e.kod;
    throw e;
  }
  throw new Error('hata beklendi');
};

function etkinlestir(): number {
  servis.kalibrasyonKaydet(testKalibrasyonu());
  const o = servis.katalogOner();
  return servis.katalogOnayla({ surum: o.surum, onayId: o.onayId, hash: o.hash }).etkinSurum;
}

describe('fiyat servisi', () => {
  it('durum yok → taslak → oneri_bekliyor → tamam; eksik kalibrasyonda öneri yok', () => {
    expect(servis.durum()).toEqual({ gizli: false, kalibrasyon: 'yok', etkinSurum: null, katalog: null });
    expect(servis.kalibrasyonKaydet({ paraBirimi: 'TRY' }).eksikler).toContain('saatlikKurus');
    expect(servis.durum().kalibrasyon).toBe('taslak');
    expect(hata(() => servis.katalogOner())).toBe('kalibrasyon_eksik');
    expect(servis.kalibrasyonKaydet(testKalibrasyonu())).toEqual({ eksikler: [] });
    const o = servis.katalogOner();
    expect(servis.durum()).toMatchObject({ kalibrasyon: 'oneri_bekliyor', etkinSurum: null });
    expect(db.get('SELECT kind, status, action_type FROM approval WHERE id = ?', o.onayId))
      .toEqual({ kind: 'plan', status: 'bekliyor', action_type: 'fiyat_katalogu' });
    expect(servis.hesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }))).toEqual({ tur: 'kalibrasyon_gerekli' });
    expect(servis.katalogOnayla({ surum: o.surum, onayId: o.onayId, hash: o.hash })).toEqual({ etkinSurum: 1 });
    expect(servis.durum()).toMatchObject({ kalibrasyon: 'tamam', etkinSurum: 1, katalog: { surum: 1 } });
    expect(db.get('SELECT status FROM approval WHERE id = ?', o.onayId)).toEqual({ status: 'izin' });
  });

  it('aynı içerikle yeniden öneri aynı onayı döner; içerik değişince eski onay düşer', () => {
    servis.kalibrasyonKaydet(testKalibrasyonu());
    const a = servis.katalogOner();
    expect(servis.katalogOner()).toMatchObject({ surum: a.surum, onayId: a.onayId, hash: a.hash });
    servis.kalibrasyonKaydet({ ...testKalibrasyonu(), saatlikKurus: 120_000 });
    const b = servis.katalogOner();
    expect(b.onayId).not.toBe(a.onayId);
    expect(b.surum).toBe(2);
    expect(db.get('SELECT status FROM approval WHERE id = ?', a.onayId)).toEqual({ status: 'expired' });
    expect(hata(() => servis.katalogOnayla({ surum: a.surum, onayId: a.onayId, hash: a.hash }))).toBe('katalog_onerisi_yok');
  });

  it('onaysız katalog değişmez: yanlış onay, bayat hash ya da sonradan değişen kalibrasyon reddedilir', () => {
    servis.kalibrasyonKaydet(testKalibrasyonu());
    const o = servis.katalogOner();
    expect(hata(() => servis.katalogOnayla({ ...o, onayId: '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f' }))).toBe('onay_gecersiz');
    expect(hata(() => servis.katalogOnayla({ surum: o.surum, onayId: o.onayId, hash: 'A'.repeat(43) }))).toBe('onizleme_bayat');
    db.run("UPDATE fiyat_kalibrasyon SET girdi_json = json_set(girdi_json, '$.asgariEkIsKurus', 400000)");
    expect(hata(() => servis.katalogOnayla({ surum: o.surum, onayId: o.onayId, hash: o.hash }))).toBe('onizleme_bayat');
    db.run("UPDATE approval SET status = 'ret' WHERE id = ?", o.onayId);
    expect(hata(() => servis.katalogOnayla({ surum: o.surum, onayId: o.onayId, hash: o.hash }))).toBe('onay_gecersiz');
    expect(servis.durum().etkinSurum).toBeNull();
  });

  it('hesapla etkin katalog ve emsallerle çalışır, yazmaz', () => {
    etkinlestir();
    const once = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM fiyat_karari');
    expect(servis.hesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }))).toMatchObject({
      tur: 'fiyat', onerilenKurus: 800_000, dayanak: 'kataloglu',
    });
    expect(db.get('SELECT COUNT(*) AS n FROM fiyat_karari')).toEqual(once);
  });

  it('hazirMi yalnız güncel yansıma ve kesit ≥ v5', () => {
    musteri.kesitUygula(ShowcaseKesitSemasi.parse(kesitOku('kesit-ornek-v4.json')), 'https://a.test', 1);
    expect(servis.hazirMi()).toBe(false);
    musteri.kesitUygula(ShowcaseKesitSemasi.parse(kesitOku('kesit-ornek-v5.json')), 'https://a.test', 2);
    expect(servis.hazirMi()).toBe(true);
    expect(new FiyatServisi(musteri, () => false).hazirMi()).toBe(false);
  });

  it('aylık tarama ayda bir kez; yalnız taslak döner, katalog kendiliğinden değişmez', () => {
    expect(servis.aylikTik()).toBeNull();
    etkinlestir();
    expect(servis.aylikTik()).toBeNull();
    saat = Date.parse('2026-07-01T09:00:00.000Z');
    const katalog = servis.durum().katalog;
    for (const t of [900_000, 950_000, 900_000]) yaz(t);
    const taslak = servis.aylikTik();
    expect(taslak).toMatchObject({ ay: '2026-07', etkinSurum: 1, hucreler: [{ kalem: 'yeni_sayfa', karmasiklik: 'orta', oneriKurus: 900_000, ornekAdedi: 3 }] });
    // Taslak dönerken ay izi yazılmaz; kartı yazan çağıran kesinleştirene kadar tarama tekrar eder.
    expect(servis.aylikTik()).toMatchObject({ ay: '2026-07' });
    servis.depo.taramaYaz('2026-07', saat);
    expect(servis.aylikTik()).toBeNull();
    expect(servis.durum().katalog).toEqual(katalog);
    expect(db.get("SELECT COUNT(*) AS n FROM fiyat_katalogu WHERE durum = 'oneri'")).toEqual({ n: 0 });
  });

  it('sonuçları işle: kayıp makbuz pricing_ref ile bağlanır, teklif kabulü müşteri sonucu olur', () => {
    etkinlestir();
    const sonuc = servis.hesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }));
    if (sonuc.tur !== 'fiyat') throw new Error('fiyat bekleniyordu');
    const k = servis.depo.kararAc({ musteriId: MUSTERI, ustTeklifId: null, kapsamKaynagi: 'form',
      girdi: tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }), sonuc }, saat);
    db.run('UPDATE fiyat_karari SET ref = ? WHERE ref = ?', FIXTURE_REF, k.ref);
    servis.depo.kararOnayla(FIXTURE_REF, { onaylananKurus: 125_050, duzeltmeEtiketi: 'iliski' }, saat);
    const v5 = kesitOku('kesit-ornek-v5.json');
    musteri.kesitUygula(ShowcaseKesitSemasi.parse(v5), 'https://a.test', 1);
    expect(servis.sonuclariIsle()).toBe(1);
    expect(servis.depo.karar(FIXTURE_REF)).toMatchObject({ durum: 'teklif_yazildi', teklifId: EK, musteriSonucu: null });
    v5.proposals = v5.proposals.map((t) => (t['id'] === EK ? { ...t, status: 'kabul' } : t));
    v5['content_hash'] = 'b'.repeat(64);
    musteri.kesitUygula(ShowcaseKesitSemasi.parse(v5), 'https://a.test', 2);
    expect(servis.sonuclariIsle()).toBe(1);
    expect(servis.sonuclariIsle()).toBe(0);
    expect(servis.kararlar({})).toMatchObject({ gizli: false, kararlar: [{ ref: FIXTURE_REF, musteriSonucu: 'kabul', teklifId: EK, dayanak: 'kataloglu', paraBirimi: 'TRY' }] });
  });

  it('Showcase\'te bedeli değişip kabul edilen teklif Ofis onayının kabulü sayılmaz; emsale girmez', () => {
    etkinlestir();
    const sonuc = servis.hesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }));
    if (sonuc.tur !== 'fiyat') throw new Error('fiyat bekleniyordu');
    const k = servis.depo.kararAc({ musteriId: MUSTERI, ustTeklifId: null, kapsamKaynagi: 'form',
      girdi: tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }), sonuc }, saat);
    db.run('UPDATE fiyat_karari SET ref = ? WHERE ref = ?', FIXTURE_REF, k.ref);
    servis.depo.kararOnayla(FIXTURE_REF, { onaylananKurus: 125_050, duzeltmeEtiketi: 'iliski' }, saat);
    const v5 = kesitOku('kesit-ornek-v5.json');
    const kabul = (toplam: number, hash: string, nesil: number): void => {
      v5.proposals = v5.proposals.map((t) => (t['id'] === EK ? { ...t, status: 'kabul', total_minor: toplam } : t));
      v5['content_hash'] = hash.repeat(64);
      musteri.kesitUygula(ShowcaseKesitSemasi.parse(v5), 'https://a.test', nesil);
    };
    kabul(100_000, 'c', 1);
    servis.sonuclariIsle();
    expect(servis.depo.karar(FIXTURE_REF)).toMatchObject({ teklifId: EK, onaylananKurus: 125_050, musteriSonucu: null });
    const katalog = servis.depo.etkin()?.katalog;
    if (katalog === undefined) throw new Error('katalog yok');
    expect(servis.emsaller(katalog)).toEqual([]);
    kabul(125_050, 'd', 2);
    servis.sonuclariIsle();
    expect(servis.depo.karar(FIXTURE_REF)).toMatchObject({ musteriSonucu: 'kabul' });
    kabul(80_000, 'e', 3);
    expect(servis.sonuclariIsle()).toBe(1);
    expect(servis.depo.karar(FIXTURE_REF)).toMatchObject({ musteriSonucu: null, onaylananKurus: 125_050 });
  });
});

function yaz(onaylanan: number): void {
  const k = kabulKarari({ onaylananKurus: onaylanan });
  db.run(`INSERT INTO fiyat_karari(ref, musteri_id, katalog_surumu, kapsam_kaynagi, girdi_json, girdi_ozeti, sonuc_json, para_birimi,
    onerilen_kurus, onaylanan_kurus, durum, teklif_id, musteri_sonucu, olusturma_at, karar_at) VALUES (?, ?, 1, 'form', ?, 'x', ?, 'TRY', ?, ?,
    'teklif_yazildi', ?, 'kabul', ?, ?)`, k.ref, k.musteriId, JSON.stringify(k.girdi), JSON.stringify(k.sonuc), k.onerilenKurus,
  onaylanan, EK, AN_2026, AN_2026);
}

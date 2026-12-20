import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur, fixtureOku, kesitTuret, SHOWCASE_URL } from './ortak.js';

let db: Db;
let depo: MusteriDepo;
beforeEach(() => { db = dbKur(); depo = new MusteriDepo(db); });
afterEach(() => { db.kapat(); });

const kesit = (k = fixtureOku()) => ShowcaseKesitSemasi.parse(k);
const tumSatirlar = () => ({
  durum: depo.durum(), musteriler: depo.musteriler(), hizmetler: depo.hizmetler(), odemeler: depo.odemeler(),
  teklifler: db.all('SELECT * FROM teklif_yansima ORDER BY id'),
});

describe('MusteriDepo.kesitUygula', () => {
  it('ilk kesit nesil 1 yazar; tarih ve kuruş birebir', () => {
    expect(depo.kesitUygula(kesit(), SHOWCASE_URL, 1000)).toEqual({ nesil: 1, degisti: true });
    const d = depo.durum();
    expect(d).toMatchObject({ nesil: 1, hedef: SHOWCASE_URL, cekildi_at: 1000, kesit_at: Date.parse('2026-11-25T09:00:00.000Z') });
    expect(depo.musteriler()).toHaveLength(2);
    expect(depo.hizmet('44444444-4444-4444-8444-444444444444')).toMatchObject({
      tutar_kurus: 1500050, donem_bitis: '2027-01-15', odeyen: 'biz', yansitma: 'ayri', aktif: 1, nesil: 1, silindi_at: null,
    });
    expect(depo.musteri('22222222-2222-4222-8222-222222222222')).toMatchObject({ arsiv_at: Date.parse('2026-11-01T00:00:00.000Z') });
  });

  it('aynı hedef ve özet nesli artırmaz, satır yazmaz; yalnız zaman ilerler', () => {
    depo.kesitUygula(kesit(), SHOWCASE_URL, 1000);
    const once = depo.musteriler();
    expect(depo.kesitUygula(kesit(), SHOWCASE_URL, 2000)).toEqual({ nesil: 1, degisti: false });
    expect(depo.durum()).toMatchObject({ nesil: 1, cekildi_at: 2000 });
    expect(depo.musteriler()).toEqual(once);
    // Hedef değişince aynı özet yeni nesil yazar.
    expect(depo.kesitUygula(kesit(), 'https://baska.test', 3000)).toEqual({ nesil: 2, degisti: true });
  });

  it('kaynakta silinen satır işaretlenir, verisi durur; geri gelen işaretten çıkar', () => {
    depo.kesitUygula(kesit(), SHOWCASE_URL, 1000);
    const silinmis = kesitTuret((k) => { k.proposals = []; k.payments = []; });
    expect(depo.kesitUygula(kesit(silinmis), SHOWCASE_URL, 2000)).toEqual({ nesil: 2, degisti: true });
    const teklif = db.get<{ baslik: string; silindi_at: number | null; nesil: number }>(
      'SELECT baslik, silindi_at, nesil FROM teklif_yansima WHERE id = ?', '66666666-6666-4666-8666-666666666666');
    expect(teklif).toEqual({ baslik: 'Web sitesi', silindi_at: 2000, nesil: 1 });
    expect(depo.odemeler()[0]).toMatchObject({ silindi_at: 2000, tutar_kurus: 1500050 });
    expect(depo.musteriler().every((m) => m.silindi_at === null && m.nesil === 2)).toBe(true);

    depo.kesitUygula(kesit(kesitTuret(() => undefined, 'b'.repeat(64))), SHOWCASE_URL, 3000);
    expect(depo.odemeler()[0]).toMatchObject({ silindi_at: null, nesil: 3 });
  });

  it('yazım ortasında atılan hata sonrası satırlar, nesil ve işaretler birebir eski hâlinde', () => {
    depo.kesitUygula(kesit(), SHOWCASE_URL, 1000);
    depo.kesitUygula(kesit(kesitTuret((k) => { k.proposals = []; })), SHOWCASE_URL, 2000);
    const once = tumSatirlar();
    const gercek = db.run.bind(db);
    const casus = vi.spyOn(db, 'run').mockImplementation((sql, ...p) => {
      if (sql.startsWith('UPDATE teklif_yansima')) throw new Error('disk dolu');
      return gercek(sql, ...p);
    });
    const yeni = kesitTuret((k) => { k.customers.splice(1, 1); }, 'c'.repeat(64));
    expect(() => depo.kesitUygula(kesit(yeni), SHOWCASE_URL, 3000)).toThrow('disk dolu');
    casus.mockRestore();
    expect(tumSatirlar()).toEqual(once);
  });

  it('hata kaydı veriyi ve nesli değiştirmez; başarılı çekim hatayı temizler', () => {
    depo.kesitUygula(kesit(), SHOWCASE_URL, 1000);
    depo.hataYaz('hiz_siniri', 1500, 61_500);
    expect(depo.durum()).toMatchObject({ nesil: 1, cekildi_at: 1000, son_hata_kodu: 'hiz_siniri', sonraki_izinli_at: 61_500 });
    depo.kesitUygula(kesit(), SHOWCASE_URL, 70_000);
    expect(depo.durum()).toMatchObject({ son_hata_kodu: null, sonraki_izinli_at: null, cekildi_at: 70_000 });
  });
});

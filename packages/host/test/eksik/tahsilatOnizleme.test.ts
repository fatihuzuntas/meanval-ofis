import { OdemeOdendiVerisiSemasi, ProjeTaksidiVerisiSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { EksikIslemServisi } from '../../src/eksik/islemKartAc.js';
import { islemPlaniKur, type IslemVerisi } from '../../src/eksik/islemOnizleme.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { AN, dbKur, M1, musteriEkle, servisKur } from '../oneri/ortak.js';

const TEKLIF_ID = '66666666-6666-4666-8666-666666666666';
const ODEME_ID = '55555555-5555-4555-8555-555555555555';
const TAKSIT = ProjeTaksidiVerisiSemasi.parse({
  tur: 'proje_taksidi', eylem: 'showcase_proje_taksidi', teklifId: TEKLIF_ID, toplamKurus: 30_000,
  taksitler: [
    { anahtar: 'ikinci', tutarKurus: 20_000, vade: '2031-11-29', aciklama: null },
    { anahtar: 'ilk', tutarKurus: 10_000, vade: '2015-01-01', aciklama: 'Peşinat' },
  ],
});
const ODENDI = OdemeOdendiVerisiSemasi.parse({
  tur: 'odeme_odendi', eylem: 'showcase_odeme_odendi', odemeId: ODEME_ID, tarih: '2026-11-25', dekont: null,
});

let db: Db;
beforeEach(() => {
  db = dbKur();
  musteriEkle(db, M1);
  db.run(`INSERT INTO teklif_yansima(id, musteri_id, baslik, durum, toplam_kurus, para_birimi, nesil, cekildi_at, revizyon, tur)
    VALUES (?, ?, 'Site', 'kabul', 30000, 'EUR', 1, 1, 3, 'ana')`, TEKLIF_ID, M1);
  db.run(`INSERT INTO odeme_yansima(id, musteri_id, aciklama, durum, vade, para_birimi, tutar_kurus, nesil, cekildi_at, revizyon)
    VALUES (?, ?, 'Proje bedeli', 'gecikti', '2026-10-01', 'TRY', 30000, 1, 1, 2)`, ODEME_ID, M1);
});
afterEach(() => { db.kapat(); });

function kod(fn: () => unknown): string {
  try {
    fn();
    return 'basarili';
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
}

const kartPlani = (v: IslemVerisi) => islemPlaniKur(db, v, 'kart', AN);

describe('proje taksidi önizlemesi', () => {
  it('iki tarih sınırını kabul eder, teklif türünü ve açılış anlığını saklar', () => {
    const plan = kartPlani(TAKSIT);
    expect(plan).toMatchObject({
      tur: 'proje_taksit', teklifId: TEKLIF_ID, teklifTuru: 'ana', musteriId: M1, hizmetId: null,
      acilis: { revizyon: 3, baslik: 'Site', toplamKurus: 30_000, paraBirimi: 'EUR' },
      govde: { expected_revision: 3, currency: 'EUR', total_minor: 30_000, installments: [
        { key: 'ikinci', amount_minor: 20_000, due_date: '2031-11-29', description: null },
        { key: 'ilk', amount_minor: 10_000, due_date: '2015-01-01', description: 'Peşinat' },
      ] },
    });
    expect(plan.alanlar).toContainEqual({ alan: 'installments', onceki: '0', yeni: '2' });
    expect(plan.alanlar).toContainEqual({ alan: 'first_due_date', onceki: null, yeni: '2015-01-01' });
    expect(plan.alanlar).toContainEqual({ alan: 'last_due_date', onceki: null, yeni: '2031-11-29' });
  });

  it.each([
    "durum = 'gonderildi'", 'toplam_kurus = NULL', 'toplam_kurus = 29000', 'silindi_at = 1', 'revizyon = NULL',
  ])('geçersiz teklifi reddeder (%s)', (set) => {
    db.run(`UPDATE teklif_yansima SET ${set} WHERE id = ?`, TEKLIF_ID);
    expect(kod(() => kartPlani(TAKSIT))).toBe('girdi_gecersiz');
  });

  it('bağlı alacak varken reddeder, silinmiş alacağı göz ardı eder', () => {
    db.run('UPDATE odeme_yansima SET teklif_id = ?, durum = ? WHERE id = ?', TEKLIF_ID, 'odendi', ODEME_ID);
    expect(kod(() => kartPlani(TAKSIT))).toBe('girdi_gecersiz');
    db.run('UPDATE odeme_yansima SET silindi_at = 1 WHERE id = ?', ODEME_ID);
    expect(kod(() => kartPlani(TAKSIT))).toBe('basarili');
  });

  it.each(['2014-12-31', '2031-11-30'])('sınır dışındaki taksit vadesini reddeder (%s)', (vade) => {
    const v = { ...TAKSIT, taksitler: [{ anahtar: 'tek', tutarKurus: TAKSIT.toplamKurus, vade, aciklama: null }] };
    expect(kod(() => kartPlani(v))).toBe('girdi_gecersiz');
  });

  it('kart açılışındaki para birimi veya revizyon değişince önizleme bayat olur', () => {
    const { servis, olaylar } = servisKur(db);
    const { eylem, ...params } = TAKSIT;
    const { oneriId } = new EksikIslemServisi(db, servis, () => AN).islemAc(params);
    const v = ProjeTaksidiVerisiSemasi.parse(servis.kart(oneriId).veri);
    expect(v).toMatchObject({ eylem, acilis: { revizyon: 3, baslik: 'Site', toplamKurus: 30_000, paraBirimi: 'EUR' } });
    expect(servis.liste({ yalnizSayilar: true }).acikSayilari.proje_taksidi).toBe(1);
    expect(olaylar.at(-1)).toMatchObject({ acikAdedi: 1 });
    for (const set of ["para_birimi = 'USD'", "para_birimi = 'EUR', revizyon = 4"]) {
      db.run(`UPDATE teklif_yansima SET ${set} WHERE id = ?`, TEKLIF_ID);
      expect(kod(() => islemPlaniKur(db, v, 'onizleme', AN))).toBe('onizleme_bayat');
    }
  });
});

describe('ödendi önizlemesi', () => {
  it.each(['bekliyor', 'gecikti'])('açık TL ödemesini kapatır (%s)', (durum) => {
    db.run('UPDATE odeme_yansima SET durum = ?, tahsilat_ref = ? WHERE id = ?', durum, 'Eski referans', ODEME_ID);
    const plan = kartPlani(ODENDI);
    expect(plan).toMatchObject({
      tur: 'proje_odendi', odemeId: ODEME_ID, musteriId: M1,
      acilis: { revizyon: 2, aciklama: 'Proje bedeli', tutarKurus: 30_000, paraBirimi: 'TRY' },
    });
    expect(plan.govde).toEqual({ expected_revision: 2, paid_date: '2026-11-25', collection_ref: null });
    expect(plan.alanlar).toContainEqual({ alan: 'status', onceki: durum, yeni: 'odendi' });
    expect(plan.alanlar).toContainEqual({ alan: 'collection_ref', onceki: 'Eski referans', yeni: null });
    expect(kod(() => kartPlani({ ...ODENDI, tarih: '2015-01-01' }))).toBe('basarili');
  });

  it.each([
    "durum = 'odendi'", 'tutar_kurus = NULL', "para_birimi = 'USD'", 'silindi_at = 1', 'revizyon = NULL',
  ])('geçersiz ödemeyi reddeder (%s)', (set) => {
    db.run(`UPDATE odeme_yansima SET ${set} WHERE id = ?`, ODEME_ID);
    expect(kod(() => kartPlani(ODENDI))).toBe('girdi_gecersiz');
  });

  it.each(['2014-12-31', '2026-11-26'])('sınır dışındaki ödeme tarihini reddeder (%s)', (tarih) => {
    expect(kod(() => kartPlani({ ...ODENDI, tarih }))).toBe('girdi_gecersiz');
  });

  it('dekont için Showcase sınırını uygular', () => {
    expect(kod(() => kartPlani({ ...ODENDI, dekont: 'x'.repeat(120) }))).toBe('basarili');
    expect(kod(() => kartPlani({ ...ODENDI, dekont: 'x'.repeat(121) }))).toBe('girdi_gecersiz');
  });

  it('kart açılışındaki tutar değişince önizleme bayat olur', () => {
    const { servis, olaylar } = servisKur(db);
    const { eylem, ...params } = ODENDI;
    const { oneriId } = new EksikIslemServisi(db, servis, () => AN).islemAc(params);
    const v = OdemeOdendiVerisiSemasi.parse(servis.kart(oneriId).veri);
    expect(v).toMatchObject({ eylem, acilis: { revizyon: 2, aciklama: 'Proje bedeli', tutarKurus: 30_000, paraBirimi: 'TRY' } });
    expect(servis.liste({ yalnizSayilar: true }).acikSayilari.odeme_odendi).toBe(1);
    expect(olaylar.at(-1)).toMatchObject({ acikAdedi: 1 });
    db.run('UPDATE odeme_yansima SET tutar_kurus = 31000 WHERE id = ?', ODEME_ID);
    expect(kod(() => islemPlaniKur(db, v, 'onizleme', AN))).toBe('onizleme_bayat');
  });
});

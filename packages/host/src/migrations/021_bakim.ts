import type { Migration } from './index.js';

export const bakim021: Migration = {
  surum: 21,
  ad: '021_bakim',
  uygula(db) {
    db.exec(`
      ALTER TABLE musteri_yansima ADD COLUMN ucret_erteleme_bitis TEXT;
      ALTER TABLE musteri_yansima ADD COLUMN ucret_erteleme_gerekce TEXT;
      ALTER TABLE hizmet_yansima ADD COLUMN kok_tarih TEXT;
      ALTER TABLE hizmet_yansima ADD COLUMN dahil_bitis TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN tur TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN donem_baslangic TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN donem_bitis TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN revizyon INTEGER;
      ALTER TABLE odeme_yansima ADD COLUMN bolunen_id TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN tahsilat_ref TEXT;
      CREATE INDEX IF NOT EXISTS odeme_yansima_donem ON odeme_yansima(hizmet_id, tur, donem_bitis);
      CREATE TABLE IF NOT EXISTS bakim_donem_karari(
        id INTEGER PRIMARY KEY AUTOINCREMENT, hizmet_id TEXT NOT NULL,
        donem_baslangic TEXT NOT NULL, donem_bitis TEXT NOT NULL,
        fiyat_kurus INTEGER NOT NULL CHECK(fiyat_kurus > 0), para_birimi TEXT NOT NULL,
        fiyat_kaynagi TEXT NOT NULL CHECK(fiyat_kaynagi IN ('onceki_yil','satir','elle')),
        onay_at INTEGER NOT NULL, UNIQUE(hizmet_id, donem_bitis));
      CREATE TABLE IF NOT EXISTS bekci_durumu(
        id INTEGER PRIMARY KEY CHECK(id = 1), son_tarama_gunu TEXT, son_tarama_at INTEGER, son_nesil INTEGER);
    `);
  },
};

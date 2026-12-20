import type { Migration } from './index.js';

/**
 * Kesit v5 teklif alanları (tür, üst teklif, fiyat bağı, revizyon) ve ödemenin teklif bağı; ek iş fiyatı için
 * kalibrasyon taslağı, sürümlü katalog, fiyat kararları ve aylık tarama izi. Katalog boş başlar: göç satır eklemez.
 */
export const fiyat023: Migration = {
  surum: 23,
  ad: '023_fiyat',
  uygula(db) {
    db.exec(`
      ALTER TABLE teklif_yansima ADD COLUMN tur TEXT;
      ALTER TABLE teklif_yansima ADD COLUMN ust_teklif_id TEXT;
      ALTER TABLE teklif_yansima ADD COLUMN fiyat_ref TEXT;
      ALTER TABLE teklif_yansima ADD COLUMN revizyon INTEGER;
      ALTER TABLE odeme_yansima ADD COLUMN teklif_id TEXT;
      CREATE INDEX IF NOT EXISTS odeme_yansima_teklif ON odeme_yansima(teklif_id);
      CREATE INDEX IF NOT EXISTS teklif_yansima_ref ON teklif_yansima(fiyat_ref);

      CREATE TABLE IF NOT EXISTS fiyat_kalibrasyon(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        girdi_json TEXT NOT NULL CHECK(json_valid(girdi_json)),
        guncelleme_at INTEGER NOT NULL);

      CREATE TABLE IF NOT EXISTS fiyat_katalogu(
        surum INTEGER PRIMARY KEY CHECK(surum >= 1),
        durum TEXT NOT NULL CHECK(durum IN ('oneri','etkin','emekli','reddedildi')),
        kaynak TEXT NOT NULL CHECK(kaynak IN ('kalibrasyon','kalibrasyon_onerisi')),
        para_birimi TEXT NOT NULL,
        icerik_json TEXT NOT NULL CHECK(json_valid(icerik_json)),
        icerik_ozeti TEXT NOT NULL,
        dayanak_json TEXT NOT NULL CHECK(json_valid(dayanak_json)),
        approval_id TEXT REFERENCES approval(id),
        olusturma_at INTEGER NOT NULL, onay_at INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS fiyat_katalogu_tek_etkin ON fiyat_katalogu(durum) WHERE durum = 'etkin';
      CREATE UNIQUE INDEX IF NOT EXISTS fiyat_katalogu_tek_oneri ON fiyat_katalogu(durum) WHERE durum = 'oneri';

      CREATE TABLE IF NOT EXISTS fiyat_karari(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ref TEXT NOT NULL UNIQUE,
        musteri_id TEXT NOT NULL, ust_teklif_id TEXT,
        katalog_surumu INTEGER NOT NULL REFERENCES fiyat_katalogu(surum),
        kapsam_kaynagi TEXT NOT NULL CHECK(kapsam_kaynagi IN ('model','form')),
        girdi_json TEXT NOT NULL CHECK(json_valid(girdi_json)),
        girdi_ozeti TEXT NOT NULL,
        sonuc_json TEXT NOT NULL CHECK(json_valid(sonuc_json)),
        para_birimi TEXT NOT NULL,
        onerilen_kurus INTEGER NOT NULL CHECK(onerilen_kurus > 0),
        onaylanan_kurus INTEGER CHECK(onaylanan_kurus IS NULL OR onaylanan_kurus > 0),
        duzeltme_etiketi TEXT,
        durum TEXT NOT NULL CHECK(durum IN ('oneri','onaylandi','reddedildi','teklif_yazildi')),
        oneri_id INTEGER REFERENCES musteri_oneri(id),
        teklif_id TEXT,
        musteri_sonucu TEXT CHECK(musteri_sonucu IS NULL OR musteri_sonucu IN ('kabul','red')),
        olusturma_at INTEGER NOT NULL, karar_at INTEGER, sonuc_at INTEGER);
      CREATE INDEX IF NOT EXISTS fiyat_karari_musteri ON fiyat_karari(musteri_id, olusturma_at);
      CREATE INDEX IF NOT EXISTS fiyat_karari_teklif ON fiyat_karari(teklif_id);

      CREATE TABLE IF NOT EXISTS fiyat_kalibrasyon_durumu(
        id INTEGER PRIMARY KEY CHECK(id = 1), son_ay TEXT, son_tarama_at INTEGER);
    `);
  },
};

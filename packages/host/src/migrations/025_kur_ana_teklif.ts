import type { Migration } from './index.js';

/**
 * Kesit v6: döviz alacağının TL tahsilatı yansımaya (alınan tutar, para birimi, kur, bülten günü, kaynak); döviz
 * kuru önbelleği (TCMB Döviz Satış bülteni ve elle girilen kur; aynı gün için elle kazanır, TCMB satırı ezilmez)
 * ve günlük çekim izi; site kararı Showcase ana teklifine bağlanır (`teklif_yazildi`, teklif ve müşteri sonucu).
 * Site kararı tablosu CHECK için yeniden kurulur (satırlar korunur). Göç kur satırı eklemez.
 */
export const kurAnaTeklif025: Migration = {
  surum: 25,
  ad: '025_kur_ana_teklif',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS doviz_kuru(
        para TEXT NOT NULL CHECK(para IN ('USD','EUR')),
        gun TEXT NOT NULL CHECK(gun GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        kaynak TEXT NOT NULL CHECK(kaynak IN ('tcmb','elle')),
        kur_e4 INTEGER NOT NULL CHECK(kur_e4 BETWEEN 10000 AND 100000000),
        cekildi_at INTEGER NOT NULL,
        PRIMARY KEY(para, gun, kaynak));
      CREATE TABLE IF NOT EXISTS kur_durumu(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        son_basarili_gun TEXT, deneme_gunu TEXT,
        deneme_adedi INTEGER NOT NULL DEFAULT 0 CHECK(deneme_adedi >= 0));

      ALTER TABLE odeme_yansima ADD COLUMN tahsil_kurus INTEGER;
      ALTER TABLE odeme_yansima ADD COLUMN tahsil_para TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN kur_e4 INTEGER;
      ALTER TABLE odeme_yansima ADD COLUMN kur_gunu TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN kur_kaynagi TEXT;

      ALTER TABLE site_fiyat_karari RENAME TO site_fiyat_karari_024;
      CREATE TABLE site_fiyat_karari(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ref TEXT NOT NULL UNIQUE,
        musteri_id TEXT, etiket TEXT NOT NULL,
        backend TEXT NOT NULL CHECK(backend IN ('var','yok')),
        katalog_surumu INTEGER NOT NULL REFERENCES fiyat_katalogu(surum),
        girdi_json TEXT NOT NULL CHECK(json_valid(girdi_json)),
        sonuc_json TEXT NOT NULL CHECK(json_valid(sonuc_json)),
        para_birimi TEXT NOT NULL,
        onerilen_kurus INTEGER NOT NULL CHECK(onerilen_kurus > 0),
        onaylanan_kurus INTEGER CHECK(onaylanan_kurus IS NULL OR onaylanan_kurus > 0),
        faturali INTEGER NOT NULL DEFAULT 0 CHECK(faturali IN (0,1)),
        durum TEXT NOT NULL CHECK(durum IN ('oneri','onaylandi','reddedildi','teklif_yazildi')),
        oneri_id INTEGER REFERENCES musteri_oneri(id),
        teklif_id TEXT,
        musteri_sonucu TEXT CHECK(musteri_sonucu IS NULL OR musteri_sonucu IN ('kabul','red')),
        olusturma_at INTEGER NOT NULL, karar_at INTEGER, sonuc_at INTEGER);
      INSERT INTO site_fiyat_karari(id, ref, musteri_id, etiket, backend, katalog_surumu, girdi_json, sonuc_json, para_birimi,
        onerilen_kurus, onaylanan_kurus, faturali, durum, oneri_id, olusturma_at, karar_at)
        SELECT id, ref, musteri_id, etiket, backend, katalog_surumu, girdi_json, sonuc_json, para_birimi,
          onerilen_kurus, onaylanan_kurus, faturali, durum, oneri_id, olusturma_at, karar_at FROM site_fiyat_karari_024;
      DROP TABLE site_fiyat_karari_024;
      CREATE INDEX IF NOT EXISTS site_fiyat_karari_teklif ON site_fiyat_karari(teklif_id);
    `);
  },
};

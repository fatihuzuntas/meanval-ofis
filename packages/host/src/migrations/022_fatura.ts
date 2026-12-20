import type { Migration } from './index.js';

/**
 * Kesit v4 fatura yansıması, ödemenin fatura bağı, fatura taraması izi ve elle açılan fatura kartları.
 * `kart_baslangic_gunu` göçte değil, servisin ilk taramasında yazılır (saat enjekte edilebilir kalsın).
 */
export const fatura022: Migration = {
  surum: 22,
  ad: '022_fatura',
  uygula(db) {
    db.exec(`
      ALTER TABLE odeme_yansima ADD COLUMN fatura_id TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN fatura_muaf_gerekce TEXT;
      ALTER TABLE odeme_yansima ADD COLUMN fatura_muaf_at INTEGER;
      CREATE INDEX IF NOT EXISTS odeme_yansima_fatura ON odeme_yansima(fatura_id);
      CREATE TABLE IF NOT EXISTS fatura_yansima(
        id TEXT PRIMARY KEY, musteri_id TEXT NOT NULL, tur TEXT NOT NULL, durum TEXT NOT NULL,
        belge_no TEXT, belge_tarihi TEXT, ettn TEXT, para_birimi TEXT NOT NULL, toplam_kurus INTEGER NOT NULL,
        kdv_orani_bp INTEGER, kdv_kurus INTEGER, not_metni TEXT, revizyon INTEGER NOT NULL,
        iptal_at INTEGER, iptal_gerekce TEXT, olusturma_at INTEGER, guncelleme_at INTEGER,
        nesil INTEGER NOT NULL, cekildi_at INTEGER NOT NULL, silindi_at INTEGER);
      CREATE INDEX IF NOT EXISTS fatura_yansima_musteri ON fatura_yansima(musteri_id, durum);
      CREATE TABLE IF NOT EXISTS fatura_durumu(
        id INTEGER PRIMARY KEY CHECK(id = 1), kart_baslangic_gunu TEXT NOT NULL,
        son_tarama_gunu TEXT, son_nesil INTEGER);
      CREATE TABLE IF NOT EXISTS fatura_elle_kart(odeme_id TEXT PRIMARY KEY, acilma_at INTEGER NOT NULL);
    `);
  },
};

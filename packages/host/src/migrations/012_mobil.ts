import type { Migration } from './index.js';

/**
 * Meanval Cep (mobil-uygulama §15): eşlenmiş cihaz, giden sıra/kutu (yalnız şifreli zarf), tekrar
 * koruması, gelen işlem kayıtları (hassas veri yok), mobil iş takibi ve hatırlatma erteleme sayacı.
 */
export const mobil012: Migration = {
  surum: 12,
  ad: '012_mobil',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mobil_cihaz(id TEXT PRIMARY KEY, ed_pub TEXT NOT NULL, x_pub TEXT NOT NULL,
        durum TEXT NOT NULL CHECK(durum IN ('etkin','iptal')), eslendi_at INTEGER, iptal_at INTEGER,
        push_endpoint TEXT, push_p256dh TEXT, push_auth TEXT);
      CREATE TABLE IF NOT EXISTS mobil_sira(gonderen TEXT PRIMARY KEY, deger INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mobil_giden(id TEXT PRIMARY KEY, sira INTEGER NOT NULL UNIQUE,
        zarf_json TEXT NOT NULL, canli INTEGER NOT NULL DEFAULT 0, olusturuldu INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mobil_gorulen(zarf_id TEXT PRIMARY KEY, gonderen TEXT NOT NULL,
        sira INTEGER NOT NULL, bitis INTEGER NOT NULL, UNIQUE(gonderen, sira));
      CREATE TABLE IF NOT EXISTS mobil_gelen(islem_id TEXT PRIMARY KEY, cihaz_id TEXT NOT NULL, tur TEXT NOT NULL,
        durum TEXT NOT NULL CHECK(durum IN ('isleniyor','tamam','ret','belirsiz')), gorev_id TEXT,
        sonuc_json TEXT, alindi_at INTEGER NOT NULL, guncellendi_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mobil_is(gorev_id TEXT PRIMARY KEY, islem_id TEXT NOT NULL UNIQUE,
        son_asama TEXT NOT NULL, bitti_bildirildi INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS mobil_ertele(fire_id TEXT PRIMARY KEY, cihaz_id TEXT NOT NULL, sayi INTEGER NOT NULL);
    `);
    return undefined;
  },
};

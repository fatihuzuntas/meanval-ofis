import type { Migration } from './index.js';

/**
 * Müşteri yansıması: Showcase tam kesitinin yerel kopyası. Satırlar silinmez; kaynakta kaybolan satır
 * `silindi_at` alır. Enum sütunlarında CHECK yok (değerler sonraki dalgalarda artar, sınır zod'da); tablolar
 * arasında FK yok. `yansima_durumu` tek satırdır (nesil, hedef, içerik özeti, son deneme ve bekleme).
 */
export const musteriYansima017: Migration = {
  surum: 17,
  ad: '017_musteri_yansima',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS yansima_durumu(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        nesil INTEGER NOT NULL DEFAULT 0,
        hedef TEXT, kesit_at INTEGER, cekildi_at INTEGER, icerik_ozeti TEXT,
        son_deneme_at INTEGER, son_hata_kodu TEXT, sonraki_izinli_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS musteri_yansima(
        id TEXT PRIMARY KEY, slug TEXT, ad TEXT NOT NULL, sirket TEXT, durum TEXT NOT NULL, iliski TEXT,
        arsiv_at INTEGER, olusturma_at INTEGER, guncelleme_at INTEGER,
        nesil INTEGER NOT NULL, cekildi_at INTEGER NOT NULL, silindi_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS hizmet_yansima(
        id TEXT PRIMARY KEY, musteri_id TEXT NOT NULL, tur TEXT NOT NULL, etiket TEXT, saglayici TEXT,
        donem_baslangic TEXT, donem_bitis TEXT NOT NULL, donem_yil INTEGER NOT NULL,
        tutar_kurus INTEGER, para_birimi TEXT NOT NULL,
        hesap_sahibi TEXT NOT NULL, odeyen TEXT NOT NULL, yansitma TEXT NOT NULL,
        aktif INTEGER NOT NULL CHECK(aktif IN (0,1)), olusturma_at INTEGER, guncelleme_at INTEGER,
        nesil INTEGER NOT NULL, cekildi_at INTEGER NOT NULL, silindi_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS odeme_yansima(
        id TEXT PRIMARY KEY, musteri_id TEXT NOT NULL, hizmet_id TEXT, aciklama TEXT NOT NULL, durum TEXT NOT NULL,
        vade TEXT NOT NULL, odeme_tarihi TEXT, tutar_kurus INTEGER, para_birimi TEXT NOT NULL, olusturma_at INTEGER,
        nesil INTEGER NOT NULL, cekildi_at INTEGER NOT NULL, silindi_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS teklif_yansima(
        id TEXT PRIMARY KEY, musteri_id TEXT NOT NULL, baslik TEXT NOT NULL, durum TEXT NOT NULL,
        toplam_kurus INTEGER, para_birimi TEXT NOT NULL, gecerlilik TEXT, olusturma_at INTEGER, guncelleme_at INTEGER,
        nesil INTEGER NOT NULL, cekildi_at INTEGER NOT NULL, silindi_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS hizmet_yansima_musteri ON hizmet_yansima(musteri_id, donem_bitis);
      CREATE INDEX IF NOT EXISTS odeme_yansima_musteri ON odeme_yansima(musteri_id, vade);
      CREATE INDEX IF NOT EXISTS teklif_yansima_musteri ON teklif_yansima(musteri_id);
    `);
    return undefined;
  },
};

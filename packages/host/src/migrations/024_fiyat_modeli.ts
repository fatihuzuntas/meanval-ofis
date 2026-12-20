import type { Migration } from './index.js';

/**
 * Kullanıcının 25 Kas cevapları: müşterinin yalnız Ofis'teki bilgisi (backend, ödeyecek etiketi), alacağın yerel
 * "fatura gerekli" işareti, fatura varsayılanı (satır yok: `gerekmez`), yeni site fiyat kararı, ek iş kararının
 * faturalı işareti ve bakım dönem kararında `tarife` kaynağı. Bakım kararı tablosu CHECK için yeniden kurulur
 * (satırlar korunur). Göç tutar ya da tarife satırı eklemez.
 */
export const fiyatModeli024: Migration = {
  surum: 24,
  ad: '024_fiyat_modeli',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS musteri_yerel(
        musteri_id TEXT PRIMARY KEY,
        backend TEXT NOT NULL CHECK(backend IN ('var','yok')),
        guncelleme_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS hizmet_yerel(
        hizmet_id TEXT PRIMARY KEY,
        odeyecek TEXT NOT NULL CHECK(length(odeyecek) BETWEEN 1 AND 120),
        guncelleme_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS odeme_yerel(
        odeme_id TEXT PRIMARY KEY,
        fatura_gerekli INTEGER NOT NULL CHECK(fatura_gerekli IN (0,1)),
        guncelleme_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS fatura_ayari(
        id INTEGER PRIMARY KEY CHECK(id = 1),
        varsayilan TEXT NOT NULL CHECK(varsayilan IN ('gerekmez','gerekli')),
        guncelleme_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS site_fiyat_karari(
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
        durum TEXT NOT NULL CHECK(durum IN ('oneri','onaylandi','reddedildi')),
        oneri_id INTEGER REFERENCES musteri_oneri(id),
        olusturma_at INTEGER NOT NULL, karar_at INTEGER);
      ALTER TABLE fiyat_karari ADD COLUMN faturali INTEGER NOT NULL DEFAULT 0 CHECK(faturali IN (0,1));

      ALTER TABLE bakim_donem_karari RENAME TO bakim_donem_karari_021;
      CREATE TABLE bakim_donem_karari(
        id INTEGER PRIMARY KEY AUTOINCREMENT, hizmet_id TEXT NOT NULL,
        donem_baslangic TEXT NOT NULL, donem_bitis TEXT NOT NULL,
        fiyat_kurus INTEGER NOT NULL CHECK(fiyat_kurus > 0), para_birimi TEXT NOT NULL,
        fiyat_kaynagi TEXT NOT NULL CHECK(fiyat_kaynagi IN ('onceki_yil','satir','elle','tarife')),
        onay_at INTEGER NOT NULL, UNIQUE(hizmet_id, donem_bitis));
      INSERT INTO bakim_donem_karari(id, hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi, fiyat_kaynagi, onay_at)
        SELECT id, hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi, fiyat_kaynagi, onay_at FROM bakim_donem_karari_021;
      DROP TABLE bakim_donem_karari_021;
    `);
  },
};

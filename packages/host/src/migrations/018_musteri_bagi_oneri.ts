import type { Migration } from './index.js';

/**
 * Müşteri bağları ve Onay kutusu. Kesit şema sürümü 2 alanları yansıma tablolarına eklenir (v1 kesitte NULL).
 * `musteri_bagi` yalnız yereldir; `musteri_oneri` keşif farkı, sahiplik ve bağ önerisi kartlarıdır. `tur`,
 * `alt_tur` ve `kaynak` için CHECK yok (değerler sonraki dalgalarda artar, sınır zod'da). `ALTER … ADD COLUMN`
 * yinelenince hata verir; göç tek seferlik koşar, `IF NOT EXISTS` yalnız tablo ve indekste.
 */
export const musteriBagiOneri018: Migration = {
  surum: 18,
  ad: '018_musteri_bagi_oneri',
  uygula(db) {
    db.exec(`
      ALTER TABLE musteri_yansima ADD COLUMN revizyon INTEGER;
      ALTER TABLE hizmet_yansima ADD COLUMN revizyon INTEGER;
      ALTER TABLE hizmet_yansima ADD COLUMN tanimlayici TEXT;
      ALTER TABLE hizmet_yansima ADD COLUMN bitis_kaynagi TEXT;
      ALTER TABLE hizmet_yansima ADD COLUMN bitis_dogrulama_at INTEGER;
      CREATE INDEX IF NOT EXISTS hizmet_yansima_tanimlayici ON hizmet_yansima(tanimlayici);

      CREATE TABLE IF NOT EXISTS musteri_bagi(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        musteri_id TEXT NOT NULL,
        tur TEXT NOT NULL CHECK(tur IN ('proje','repo','coolify_uygulama','klasor','fqdn','panel')),
        deger TEXT NOT NULL,
        durum TEXT NOT NULL CHECK(durum IN ('oneri','onayli','red')),
        kaynak TEXT NOT NULL,
        kanit_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(kanit_json)),
        olusturma_at INTEGER NOT NULL, karar_at INTEGER,
        UNIQUE(musteri_id, tur, deger)
      );
      CREATE INDEX IF NOT EXISTS musteri_bagi_deger ON musteri_bagi(tur, deger, durum);

      CREATE TABLE IF NOT EXISTS musteri_oneri(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedupe_key TEXT NOT NULL UNIQUE,
        tur TEXT NOT NULL, alt_tur TEXT,
        musteri_id TEXT, hizmet_id TEXT, varlik TEXT,
        veri_json TEXT NOT NULL CHECK(json_valid(veri_json)),
        kanit_ozeti TEXT NOT NULL,
        durum TEXT NOT NULL CHECK(durum IN ('acik','onay_bekliyor','uygulaniyor','uygulandi','reddedildi','gecersiz','hata')),
        approval_id TEXT REFERENCES approval(id),
        mutation_key TEXT, onizleme_hash TEXT,
        bekleyen_makbuz INTEGER NOT NULL DEFAULT 0 CHECK(bekleyen_makbuz IN (0,1)),
        sonuc_json TEXT,
        olusturma_at INTEGER NOT NULL, guncelleme_at INTEGER NOT NULL, karar_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS musteri_oneri_durum ON musteri_oneri(durum, tur, olusturma_at);
    `);
    return undefined;
  },
};

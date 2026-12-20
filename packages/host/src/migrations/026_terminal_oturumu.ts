import type { Migration } from './index.js';

/**
 * Gömülü Claude terminali oturum kaydı (`terminal_oturumu`).
 * Yalnız opak kimlik, hedef, hesap, hassasiyet, durum ve zaman izleri saklanır;
 * prompt, başlık, terminal baytı veya SDK özeti için sütun açılmaz.
 */
export const terminalOturumu026: Migration = {
  surum: 26,
  ad: '026_terminal_oturumu',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS terminal_oturumu(
        term_id TEXT PRIMARY KEY NOT NULL CHECK(length(term_id) > 0),
        session_id TEXT NOT NULL UNIQUE CHECK(length(session_id) > 0),
        hedef_tur TEXT NOT NULL CHECK(hedef_tur IN ('proje','kisisel')),
        hedef_id TEXT NOT NULL CHECK(length(hedef_id) > 0 AND hedef_id NOT GLOB '*[^A-Za-z0-9._-]*' AND hedef_id NOT IN ('.','..')),
        hesap_id TEXT NOT NULL CHECK(length(hesap_id) > 0),
        hassasiyet TEXT NOT NULL CHECK(hassasiyet IN ('is','ozel')),
        durum TEXT NOT NULL CHECK(durum IN ('canli','bitti','kesildi')),
        baslangic INTEGER NOT NULL CHECK(baslangic >= 0),
        son_etkinlik INTEGER NOT NULL CHECK(son_etkinlik >= 0),
        bitis INTEGER CHECK(bitis IS NULL OR bitis >= 0),
        cikis_kodu INTEGER
      );
      CREATE INDEX IF NOT EXISTS terminal_oturumu_hedef
        ON terminal_oturumu(hedef_tur, hedef_id, hesap_id, son_etkinlik DESC);
    `);
  },
};

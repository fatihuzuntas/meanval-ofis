import type { Migration } from '../../migrations/index.js';

/** ilan_kaydi.kaynak CHECK kümesi (göç 10'dan beri LinkedIn dahil). */
const ILAN_KAYNAKLARI = "'kariyer_net', 'kariyer_kapisi', 'iskur', 'linkedin', 'sirket'";
const ILAN_KAYDI_SUTUNLARI = 'anahtar_hash, kaynak, puan, durum, ilk_gorulme, son_gorulme, basvuru_at, tarama_id, veri_enc, elle_isaretli';

export function ilanKasaGocu(surum: number): Migration {
  return {
    surum,
    ad: `${String(surum).padStart(3, '0')}_ilan`,
    uygula(db) {
      db.exec(`
        CREATE TABLE ilan_tarama (
          id TEXT PRIMARY KEY NOT NULL,
          term_id TEXT NOT NULL,
          durum TEXT NOT NULL CHECK(durum IN ('suruyor', 'bitti', 'kesildi')),
          baslangic INTEGER NOT NULL,
          bitis INTEGER,
          yeni_sayisi INTEGER NOT NULL DEFAULT 0,
          uygun_sayisi INTEGER NOT NULL DEFAULT 0,
          basvuru_sayisi INTEGER NOT NULL DEFAULT 0,
          veri_enc BLOB NOT NULL,
          CHECK((durum = 'suruyor') = (bitis IS NULL))
        );
        CREATE UNIQUE INDEX ilan_tarama_suren ON ilan_tarama(durum) WHERE durum = 'suruyor';
        CREATE TABLE ilan_kaydi (
          anahtar_hash TEXT PRIMARY KEY NOT NULL,
          kaynak TEXT NOT NULL CHECK(kaynak IN ('kariyer_net', 'kariyer_kapisi', 'iskur', 'sirket')),
          puan INTEGER NOT NULL CHECK(puan BETWEEN 0 AND 100),
          durum TEXT NOT NULL CHECK(durum IN ('yeni', 'uygun', 'basvuruldu', 'belirsiz', 'vazgecildi', 'engel', 'elendi')),
          ilk_gorulme INTEGER NOT NULL,
          son_gorulme INTEGER NOT NULL CHECK(son_gorulme >= ilk_gorulme),
          basvuru_at INTEGER,
          tarama_id TEXT NOT NULL REFERENCES ilan_tarama(id),
          veri_enc BLOB NOT NULL,
          elle_isaretli INTEGER NOT NULL DEFAULT 0 CHECK(elle_isaretli IN (0, 1)),
          CHECK((durum = 'basvuruldu') = (basvuru_at IS NOT NULL))
        );
        CREATE INDEX ilan_kaydi_durum ON ilan_kaydi(durum, son_gorulme DESC);
        CREATE INDEX ilan_kaydi_tarama ON ilan_kaydi(tarama_id);
        CREATE TABLE ilan_zaman (
          id INTEGER PRIMARY KEY CHECK(id = 1),
          ertelendi_at INTEGER,
          atlanan_at INTEGER
        );
        INSERT INTO ilan_zaman(id) VALUES (1);
      `);
      return undefined;
    },
  };
}

/**
 * 4 Ara 2026, kullanıcı: LinkedIn serbest. SQLite CHECK değiştirilemediği için ilan_kaydi yeniden kurulur (eski tablo
 * `_009` adıyla taşınıp silinir); satırlar, kimlikler ve şifreli veri (AAD tablo adı aynı) olduğu gibi taşınır.
 */
export function ilanLinkedinGocu(surum: number): Migration {
  return {
    surum,
    ad: `${String(surum).padStart(3, '0')}_ilan_linkedin`,
    uygula(db) {
      db.exec(`
        ALTER TABLE ilan_kaydi RENAME TO ilan_kaydi_009;
        CREATE TABLE ilan_kaydi (
          anahtar_hash TEXT PRIMARY KEY NOT NULL,
          kaynak TEXT NOT NULL CHECK(kaynak IN (${ILAN_KAYNAKLARI})),
          puan INTEGER NOT NULL CHECK(puan BETWEEN 0 AND 100),
          durum TEXT NOT NULL CHECK(durum IN ('yeni', 'uygun', 'basvuruldu', 'belirsiz', 'vazgecildi', 'engel', 'elendi')),
          ilk_gorulme INTEGER NOT NULL,
          son_gorulme INTEGER NOT NULL CHECK(son_gorulme >= ilk_gorulme),
          basvuru_at INTEGER,
          tarama_id TEXT NOT NULL REFERENCES ilan_tarama(id),
          veri_enc BLOB NOT NULL,
          elle_isaretli INTEGER NOT NULL DEFAULT 0 CHECK(elle_isaretli IN (0, 1)),
          CHECK((durum = 'basvuruldu') = (basvuru_at IS NOT NULL))
        );
        INSERT INTO ilan_kaydi (${ILAN_KAYDI_SUTUNLARI}) SELECT ${ILAN_KAYDI_SUTUNLARI} FROM ilan_kaydi_009;
        DROP TABLE ilan_kaydi_009;
        CREATE INDEX ilan_kaydi_durum ON ilan_kaydi(durum, son_gorulme DESC);
        CREATE INDEX ilan_kaydi_tarama ON ilan_kaydi(tarama_id);
      `);
      return undefined;
    },
  };
}

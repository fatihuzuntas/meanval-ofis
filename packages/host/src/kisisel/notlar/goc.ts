// Notlar kasa göçü (kisisel.db, v4 §27.5). Düz sütunlar yalnız sorgu içindir; başlık, gövde ve vade saati
// `veri_enc` içindedir. `saglik` öğeye görev bağlanamaz: DB düzeyinde de CHECK ile kapalı.
import type { Migration } from '../../migrations/index.js';

export const NOTLAR_SEMASI = `
  CREATE TABLE IF NOT EXISTS personal_item(id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN('not','yapilacak')),
    sinif TEXT NOT NULL CHECK(sinif IN('ozel','saglik')),
    due_date TEXT,
    status TEXT NOT NULL CHECK(status IN('acik','tamam')),
    revision INTEGER NOT NULL DEFAULT 1,
    task_id TEXT,
    created_at INTEGER NOT NULL,
    veri_enc BLOB NOT NULL,
    CHECK(NOT(sinif = 'saglik' AND task_id IS NOT NULL)));
  CREATE INDEX IF NOT EXISTS personal_item_vade ON personal_item(due_date);
  CREATE TABLE IF NOT EXISTS personal_item_bildirim(id TEXT PRIMARY KEY, vade_ani INTEGER NOT NULL);
`;

export function notlarKasaGocu(surum: number): Migration {
  return {
    surum,
    ad: `${String(surum).padStart(3, '0')}_notlar`,
    uygula(db) {
      db.exec(NOTLAR_SEMASI);
      return undefined;
    },
  };
}

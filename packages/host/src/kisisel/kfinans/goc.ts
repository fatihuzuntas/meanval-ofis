import type { Migration } from '../../migrations/index.js';

// Bu göç kişisel kasaya uygulanmalıdır; ofis.db'ye kaydedilmez.
export const kfinans007: Migration = {
  surum: 7, ad: '007_kisisel_finans', uygula(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS ledger_entry(id TEXT PRIMARY KEY, entry_date TEXT NOT NULL, veri_enc BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS share_grant(id TEXT PRIMARY KEY, preview_hash TEXT NOT NULL UNIQUE, soru_hash TEXT NOT NULL,
        alici TEXT NOT NULL, created_at INTEGER NOT NULL, consumed_at INTEGER);
      CREATE TABLE IF NOT EXISTS finance_answer(id TEXT PRIMARY KEY, veri_enc BLOB NOT NULL);`);
    return undefined;
  },
};

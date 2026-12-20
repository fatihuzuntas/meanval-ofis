import type { Migration } from './index.js';

export const gorevHassasiyeti008: Migration = {
  surum: 8,
  ad: '008_gorev_hassasiyeti',
  uygula(db) {
    // Güncel 001 sütunu zaten oluşturur. Eski şemalara burada eklenir.
    const sutunlar = db.all<{ name: string }>('PRAGMA table_info(task)');
    if (!sutunlar.some(({ name }) => name === 'sensitivity')) {
      db.exec(`ALTER TABLE task ADD COLUMN sensitivity TEXT NOT NULL DEFAULT 'is'
        CHECK(sensitivity IN ('is','ozel','finans'))`);
    }
    return undefined;
  },
};

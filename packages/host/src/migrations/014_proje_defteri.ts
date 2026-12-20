import type { Migration } from './index.js';

/** Proje defteri: elle kilometre taşları (otomatik satırlar sorgu anında mevcut tablolardan kurulur). */
export const projeDefteri014: Migration = {
  surum: 14,
  ad: '014_proje_defteri',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS project_milestone(id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('baslangic','musteri_gorusmesi','domain','odeme','sunucu','arayuz_oturumu','not')),
        at INTEGER NOT NULL, title TEXT NOT NULL, data_json TEXT NOT NULL CHECK(json_valid(data_json)),
        revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS project_milestone_proje ON project_milestone(project_id, at);
    `);
    return undefined;
  },
};

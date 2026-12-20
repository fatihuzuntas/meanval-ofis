import type { Migration } from './index.js';

export const gorevEkleri015: Migration = {
  surum: 15,
  ad: '015_gorev_ekleri',
  uygula(db) {
    db.exec(`
      CREATE TABLE task_attachment (
        id TEXT PRIMARY KEY NOT NULL,
        task_id TEXT REFERENCES task(id) ON DELETE CASCADE,
        position INTEGER CHECK (position BETWEEN 1 AND 6),
        filename TEXT,
        bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 8388608),
        chunk_count INTEGER NOT NULL CHECK (chunk_count > 0),
        next_chunk INTEGER NOT NULL CHECK (next_chunk BETWEEN 1 AND chunk_count),
        last_chunk_bytes INTEGER NOT NULL CHECK (last_chunk_bytes BETWEEN 1 AND 524288),
        sha256 TEXT,
        extension TEXT CHECK (extension IN ('png', 'jpg', 'gif', 'webp')),
        updated_at INTEGER NOT NULL,
        CHECK ((task_id IS NULL) = (position IS NULL) AND (task_id IS NULL) = (filename IS NULL)),
        CHECK ((next_chunk = chunk_count) = (sha256 IS NOT NULL AND extension IS NOT NULL)),
        CHECK (task_id IS NULL OR next_chunk = chunk_count),
        UNIQUE (task_id, position)
      );
    `);
    return undefined;
  },
};

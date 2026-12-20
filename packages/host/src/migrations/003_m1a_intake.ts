import type { Migration } from './index.js';

export const intake003: Migration = {
  surum: 3,
  ad: '003_m1a_intake',
  uygula(db) {
    db.exec(`
      CREATE TABLE intake_session (
        id TEXT PRIMARY KEY, task_id TEXT REFERENCES task(id),
        status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
        draft_json TEXT NOT NULL, missing_json TEXT NOT NULL,
        mutation_key TEXT UNIQUE, payload_hash TEXT,
        approval_id TEXT REFERENCES approval(id), crm_ids_json TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        session_json TEXT NOT NULL, preview_json TEXT, error_json TEXT,
        pending_receipt INTEGER NOT NULL DEFAULT 0,
        setup_status TEXT NOT NULL DEFAULT 'yok', local_project_id TEXT
      );
    `);
  },
};

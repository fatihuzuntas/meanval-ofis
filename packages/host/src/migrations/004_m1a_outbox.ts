import type { Migration } from './index.js';

export const m1aOutbox004: Migration = {
  surum: 4,
  ad: '004_m1a_outbox',
  uygula(db) {
    db.exec(`
      CREATE TABLE notification_outbox (
        id TEXT PRIMARY KEY,
        dedupe_key TEXT NOT NULL,
        source_event_id INTEGER REFERENCES event(id),
        topic TEXT NOT NULL,
        ref_id TEXT,
        payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
        policy_revision TEXT NOT NULL,
        org_id TEXT,
        channel TEXT NOT NULL DEFAULT 'telegram' CHECK(channel IN ('telegram','mac')),
        sensitivity TEXT NOT NULL DEFAULT 'is' CHECK(sensitivity IN ('is','ozel','finans','saglik')),
        status TEXT NOT NULL CHECK(status IN ('bekliyor','gonderildi','teslim_edilemedi','iptal')),
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER,
        lease_until INTEGER,
        sent_at INTEGER,
        channel_ref TEXT,
        last_error TEXT,
        parca_imleci TEXT,
        UNIQUE(channel, dedupe_key),
        CHECK(sensitivity = 'is' OR (ref_id IS NOT NULL AND payload_json = json_object('kimlik', ref_id)))
      );
      CREATE INDEX notification_outbox_hazir ON notification_outbox(next_attempt_at, id)
        WHERE status = 'bekliyor';
      CREATE INDEX notification_outbox_konu ON notification_outbox(channel, topic, ref_id);
    `);
  },
};

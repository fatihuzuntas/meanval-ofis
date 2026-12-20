// M3 yetenek tabloları: capability_probe, artifact (plan §25.1). 001-005'e dokunulmaz.
// migrations/index.ts kaydı lead'indir; testler listeyi kendi verir.
import type { Migration } from './index.js';

export const YETENEK_TABLOLARI = ['capability_probe', 'artifact'] as const;

export const yetenek006: Migration = {
  surum: 6,
  ad: '006_m3_yetenek',
  uygula(db) {
    db.exec(`
      CREATE TABLE capability_probe (
        id TEXT PRIMARY KEY,
        capability_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider IN ('claude','codex','agy')),
        account_ref TEXT NOT NULL,
        model TEXT,
        transport TEXT NOT NULL CHECK(transport IN ('cli','sdk','desktop')),
        provider_version TEXT,
        profile_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('available','missing','blocked','unknown','stale')),
        evidence_level TEXT NOT NULL CHECK(evidence_level IN ('denendi','yardim_dokuman','tahmin')),
        evidence_ref TEXT,
        observed_at INTEGER NOT NULL,
        result_json TEXT NOT NULL CHECK(json_valid(result_json))
      );
      CREATE INDEX capability_probe_son ON capability_probe(capability_id, provider, account_ref, observed_at);

      CREATE TABLE artifact (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES run(id),
        project_id TEXT,
        kind TEXT NOT NULL CHECK(kind IN ('image','svg','document','audio','video','other')),
        source_path TEXT,
        local_path TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL CHECK(size > 0),
        hash TEXT NOT NULL CHECK(length(hash) = 64),
        width INTEGER CHECK(width IS NULL OR width > 0),
        height INTEGER CHECK(height IS NULL OR height > 0),
        provider TEXT NOT NULL CHECK(provider IN ('claude','codex','agy','demo')),
        requested_model TEXT,
        effective_model TEXT,
        parent_artifact_id TEXT REFERENCES artifact(id),
        created_at INTEGER NOT NULL,
        UNIQUE(run_id, hash)
      );
      CREATE INDEX artifact_run ON artifact(run_id, created_at);
    `);
    return undefined;
  },
};

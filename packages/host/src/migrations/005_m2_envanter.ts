// M2 GitHub envanter tabloları: repo_inventory, contribution, inventory_sync (plan §25.1).
// 003 ve 004 M1a için ayrılmıştır; bu göç 005 sürümüyle eklenir.
import type { Migration } from './index.js';

export const ENVANTER_TABLOLARI = ['repo_inventory', 'contribution', 'inventory_sync'] as const;

export const envanter005: Migration = {
  surum: 5,
  ad: '005_m2_envanter',
  uygula(db) {
    db.exec(`
      CREATE TABLE repo_inventory (
        id TEXT PRIMARY KEY,
        node_id TEXT UNIQUE,
        full_name TEXT NOT NULL,
        normalized_full_name TEXT NOT NULL UNIQUE,
        owner TEXT NOT NULL,
        roles_json TEXT NOT NULL CHECK(json_valid(roles_json)),
        viewer_permission TEXT CHECK(
          viewer_permission IS NULL OR viewer_permission IN ('ADMIN','MAINTAIN','WRITE','TRIAGE','READ')
        ),
        local_path TEXT,
        clone_state TEXT NOT NULL CHECK(clone_state IN ('remote','cloning','local','error')),
        suggested_state TEXT NOT NULL CHECK(suggested_state IN ('aktif','gecici','beklemede','arsiv','haric')),
        pushed_at TEXT,
        observed_at INTEGER NOT NULL,
        coverage TEXT NOT NULL CHECK(coverage IN ('complete','partial','reconcile_needed','unverified')),
        metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json))
      );

      CREATE TABLE contribution (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL REFERENCES repo_inventory(id),
        actor TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('commit','pr')),
        count INTEGER NOT NULL CHECK(count >= 0),
        merged_count INTEGER CHECK(merged_count IS NULL OR merged_count >= 0),
        window_start TEXT NOT NULL,
        window_end TEXT NOT NULL,
        source TEXT NOT NULL,
        completeness TEXT NOT NULL CHECK(
          completeness IN ('complete','partial','restricted_private','window_limited')
        ),
        observed_at INTEGER NOT NULL,
        UNIQUE(repo_id, actor, kind, window_start, window_end, source)
      );

      CREATE TABLE inventory_sync (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        status TEXT NOT NULL CHECK(status IN ('running','complete','partial','error')),
        cursor_json TEXT CHECK(cursor_json IS NULL OR json_valid(cursor_json)),
        counts_json TEXT NOT NULL CHECK(json_valid(counts_json)),
        coverage_json TEXT NOT NULL CHECK(json_valid(coverage_json)),
        last_error TEXT
      );

      CREATE INDEX repo_inventory_owner ON repo_inventory(owner);
      CREATE INDEX repo_inventory_clone_state ON repo_inventory(clone_state);
      CREATE INDEX contribution_repo_actor ON contribution(repo_id, actor);
      CREATE INDEX inventory_sync_started ON inventory_sync(started_at DESC);
    `);
  },
};

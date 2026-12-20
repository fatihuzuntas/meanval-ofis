// 001: §10.3 çekirdek şeması (12 tablo) aynen + v4 §26.2'nin çekirdek tablolara gömülen sütunları.
// v4 eki (ilk şemaya gömülür, ayrı göç yok): run.org_id, task.sensitivity, run_org indeksi.
// notification_outbox ve diğer §25.1 tabloları sonraki dalganın migration'ındadır.
import type { Migration } from './index.js';

const SQL = `
CREATE TABLE task(id TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK(source IN('kullanici','rutin','demo')),
  prompt TEXT NOT NULL, target TEXT NOT NULL, plan_json TEXT,
  status TEXT NOT NULL CHECK(status IN('planlaniyor','plan_bekliyor','suruyor','bitti','hata','iptal')),
  sensitivity TEXT NOT NULL DEFAULT 'is' CHECK(sensitivity IN ('is','ozel','finans')));  -- v4 §26.2

CREATE TABLE step(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES task(id), idx INTEGER NOT NULL,
  employee_id TEXT NOT NULL, project_id TEXT, instruction TEXT NOT NULL, input_report TEXT,
  status TEXT NOT NULL, UNIQUE(task_id, idx));

CREATE TABLE run(id TEXT PRIMARY KEY, step_id TEXT NOT NULL REFERENCES step(id), attempt INTEGER NOT NULL,
  provider TEXT NOT NULL, account_id TEXT NOT NULL, model TEXT, cwd TEXT NOT NULL,
  session_id TEXT, pid INTEGER, pgid INTEGER, config_hash TEXT NOT NULL,
  pre_head TEXT, pre_stash TEXT,                         -- koşu öncesi git anlık görüntüsü
  status TEXT NOT NULL CHECK(status IN('kuyrukta','basliyor','calisiyor','onay_bekliyor','limit_bekliyor',
                                       'bitti','hata','interrupted','iptal','external')),
  started_at INTEGER, ended_at INTEGER,
  tok_in INTEGER, tok_out INTEGER, tok_cache INTEGER, cost_usd REAL,   -- NULL = bilinmiyor
  attribution_hit INTEGER NOT NULL DEFAULT 0, report_path TEXT,
  org_id TEXT);                                          -- v4 §26.2: koşu başındaki kurum damgası

CREATE TABLE event(id INTEGER PRIMARY KEY AUTOINCREMENT,   -- abonelik imleci (lastEventId)
  run_id TEXT, seq INTEGER, ts INTEGER NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
  UNIQUE(run_id, seq));

CREATE TABLE approval(id TEXT PRIMARY KEY, run_id TEXT, task_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN('dis_eylem','plan')),
  action_type TEXT, summary TEXT NOT NULL, input_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN('bekliyor','izin','ret','expired')),
  requested_at INTEGER NOT NULL, resolved_at INTEGER);

CREATE TABLE proposal(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN('git.push','komut','deploy','bilgi')),
  project_id TEXT, payload_json TEXT NOT NULL, result TEXT,
  status TEXT NOT NULL CHECK(status IN('acik','yurutuldu','reddedildi','hata')), decided_at INTEGER);

CREATE TABLE account_state(account_id TEXT PRIMARY KEY, health TEXT NOT NULL, plan TEXT,
  windows_json TEXT, limited_until INTEGER, observed_at INTEGER NOT NULL, source TEXT);

CREATE TABLE routine_fire(routine_id TEXT NOT NULL, scheduled_for INTEGER NOT NULL, task_id TEXT,
  outcome TEXT NOT NULL CHECK(outcome IN('calisti','atlandi','bekliyor')),
  PRIMARY KEY(routine_id, scheduled_for));

CREATE TABLE env_snapshot(kind TEXT NOT NULL, target TEXT NOT NULL, observed_at INTEGER NOT NULL,
  data_json TEXT NOT NULL, PRIMARY KEY(kind, target));     -- git, coolify, mcp, calistir profilleri

CREATE TABLE project_transition(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
  from_status TEXT, to_status TEXT NOT NULL, at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK(source IN('kullanici','oneri','yaml','icealim')), note TEXT);

CREATE TABLE lifecycle_hint(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, rule TEXT NOT NULL,
  created_at INTEGER NOT NULL, answer TEXT CHECK(answer IN('kabul','ertele','sorma')),
  snooze_until INTEGER, UNIQUE(project_id, rule, created_at));

CREATE TABLE proc(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, profile_id TEXT NOT NULL,
  pid INTEGER, pgid INTEGER, pid_started_at INTEGER, port INTEGER, log_path TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN('basliyor','hazir','saglikli','yanitsiz','durdu','coktu','sahipsiz')),
  started_at INTEGER NOT NULL, ended_at INTEGER, exit_code INTEGER);

CREATE INDEX run_org ON run(org_id, started_at);         -- v4 §26.2
`;

/** §10.3 tablo adları; test ve sağlık denetimi için. */
export const CEKIRDEK_TABLOLAR = [
  'task',
  'step',
  'run',
  'event',
  'approval',
  'proposal',
  'account_state',
  'routine_fire',
  'env_snapshot',
  'project_transition',
  'lifecycle_hint',
  'proc',
] as const;

export const cekirdek001: Migration = {
  surum: 1,
  ad: '001_cekirdek',
  uygula(db) {
    db.exec(SQL);
  },
};

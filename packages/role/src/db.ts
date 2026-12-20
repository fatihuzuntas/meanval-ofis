// Röle veritabanı (role.db): cihaz, eşleme, şifreli zarf kuyruğu, push planı, imza tekrar tablosu.
// İçerik yalnız şifreli zarf/push gövdesi ve üst veridir; düz metin yazılmaz.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type SqlDeger = SQLInputValue;

export interface RoleDb {
  get<T extends object>(sql: string, ...p: SqlDeger[]): T | undefined;
  all<T extends object>(sql: string, ...p: SqlDeger[]): T[];
  run(sql: string, ...p: SqlDeger[]): { changes: number };
  /** Senkron transaction (iç içe çağrı dış işleme katılır). */
  tx<T>(fn: () => T): T;
  kapat(): void;
}

const SURUM = 1;

const SEMA = `
CREATE TABLE IF NOT EXISTS ayar (anahtar TEXT PRIMARY KEY, deger TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cihaz (
  id TEXT PRIMARY KEY,
  ed_pub TEXT NOT NULL,
  x_pub TEXT NOT NULL,
  durum TEXT NOT NULL CHECK (durum IN ('bekliyor','etkin','iptal')),
  esleme_id TEXT,
  olusturuldu INTEGER NOT NULL,
  guncellendi INTEGER NOT NULL,
  push_endpoint TEXT,
  push_durum TEXT CHECK (push_durum IN ('gecerli','gecersiz_uc')),
  push_plan_bitis INTEGER
);
CREATE TABLE IF NOT EXISTS esleme (
  id TEXT PRIMARY KEY,
  durum TEXT NOT NULL CHECK (durum IN ('acik','katildi','tamam','reddedildi','suresi_doldu')),
  bitis INTEGER NOT NULL,
  cihaz_id TEXT,
  katilim_json TEXT,
  olusturuldu INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS zarf (
  no INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  yon TEXT NOT NULL CHECK (yon IN ('tm','mt')),
  gonderen TEXT NOT NULL,
  alici TEXT NOT NULL,
  birlesim TEXT,
  bitis INTEGER NOT NULL,
  boyut INTEGER NOT NULL,
  json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS zarf_alici ON zarf (alici, no);
CREATE INDEX IF NOT EXISTS zarf_birlesim ON zarf (alici, birlesim);
CREATE TABLE IF NOT EXISTS gorulen_zarf (id TEXT PRIMARY KEY, saklama_bitis INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS suresi_dolan (id TEXT PRIMARY KEY, gonderen TEXT NOT NULL, zaman INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS push_plan (
  push_id TEXT PRIMARY KEY,
  cihaz_id TEXT NOT NULL,
  zaman INTEGER NOT NULL,
  govde TEXT NOT NULL,
  ttl_sn INTEGER NOT NULL,
  aciliyet TEXT NOT NULL,
  konu TEXT,
  ertele_dk INTEGER,
  ertele_hak INTEGER,
  durum TEXT NOT NULL CHECK (durum IN ('bekliyor','ertelendi','gonderildi')),
  sonraki INTEGER NOT NULL,
  deneme INTEGER NOT NULL DEFAULT 0,
  gonderildi_at INTEGER
);
CREATE INDEX IF NOT EXISTS push_plan_sonraki ON push_plan (durum, sonraki);
CREATE TABLE IF NOT EXISTS http_imza (imza TEXT PRIMARY KEY, bitis INTEGER NOT NULL);
`;

class SqliteRoleDb implements RoleDb {
  readonly #ham: DatabaseSync;
  readonly #onbellek = new Map<string, StatementSync>();
  #derinlik = 0;

  constructor(ham: DatabaseSync) {
    this.#ham = ham;
  }

  #hazirla(sql: string): StatementSync {
    let ifade = this.#onbellek.get(sql);
    if (ifade === undefined) {
      ifade = this.#ham.prepare(sql);
      this.#onbellek.set(sql, ifade);
    }
    return ifade;
  }

  get<T extends object>(sql: string, ...p: SqlDeger[]): T | undefined {
    return this.#hazirla(sql).get(...p) as T | undefined;
  }

  all<T extends object>(sql: string, ...p: SqlDeger[]): T[] {
    return this.#hazirla(sql).all(...p) as T[];
  }

  run(sql: string, ...p: SqlDeger[]): { changes: number } {
    const r = this.#hazirla(sql).run(...p);
    return { changes: Number(r.changes) };
  }

  tx<T>(fn: () => T): T {
    if (this.#derinlik > 0) return fn();
    this.#ham.exec('BEGIN IMMEDIATE');
    this.#derinlik += 1;
    try {
      const sonuc = fn();
      if (sonuc instanceof Promise) throw new Error('tx içinde Promise yok');
      this.#ham.exec('COMMIT');
      return sonuc;
    } catch (hata) {
      if (this.#ham.isTransaction) this.#ham.exec('ROLLBACK');
      throw hata;
    } finally {
      this.#derinlik -= 1;
    }
  }

  kapat(): void {
    this.#onbellek.clear();
    if (this.#ham.isOpen) this.#ham.close();
  }
}

/** `dizin/role.db` dosyasını açar (yoksa oluşturur), WAL ve şemayı kurar. */
export function roleDbAc(dizin: string): RoleDb {
  mkdirSync(dizin, { recursive: true, mode: 0o700 });
  const ham = new DatabaseSync(join(dizin, 'role.db'));
  try {
    ham.exec('PRAGMA busy_timeout = 5000');
    ham.exec('PRAGMA journal_mode = WAL');
    ham.exec('PRAGMA secure_delete = ON');
    const surum = ham.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
    if ((surum?.user_version ?? 0) < SURUM) {
      ham.exec(SEMA);
      ham.exec(`PRAGMA user_version = ${SURUM}`);
    }
  } catch (hata) {
    ham.close();
    throw hata;
  }
  return new SqliteRoleDb(ham);
}

export function ayarOkuDb(db: RoleDb, anahtar: string): string | null {
  return db.get<{ deger: string }>('SELECT deger FROM ayar WHERE anahtar = ?', anahtar)?.deger ?? null;
}

export function ayarYazDb(db: RoleDb, anahtar: string, deger: string): void {
  db.run('INSERT INTO ayar (anahtar, deger) VALUES (?, ?) ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger', anahtar, deger);
}

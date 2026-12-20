// SQLite'a tek kapı (plan §3.5). Tüm host erişimi bu dar arayüzden geçer.
// Kaçış yolu: node:sqlite deneysel olduğundan gerekirse yalnız bu dosyanın içi
// better-sqlite3'e taşınır; `Db` arayüzü değişmez.
import { randomBytes } from 'node:crypto';
import { constants, lstatSync, openSync, closeSync, fstatSync, fchmodSync, type Stats } from 'node:fs';
import { chmod, open, rename, rm } from 'node:fs/promises';
import { backup as sqliteYedek, DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type SqlGirdi = SQLInputValue;
export type SqlCikti = null | number | bigint | string | Uint8Array;
export type Satir = Record<string, SqlCikti>;

export interface CalistirSonucu {
  changes: number;
  lastInsertRowid: number;
}

export interface Db {
  exec(sql: string): void;
  get<T extends object = Satir>(sql: string, ...params: SqlGirdi[]): T | undefined;
  all<T extends object = Satir>(sql: string, ...params: SqlGirdi[]): T[];
  run(sql: string, ...params: SqlGirdi[]): CalistirSonucu;
  /** Senkron transaction. İç içe çağrı SAVEPOINT olur; Promise döndüren fn reddedilir. */
  tx<T>(fn: () => T): T;
  /** Çevrimiçi yedek (WAL ile tutarlı). */
  backup(hedefYol: string): Promise<void>;
  /** WAL dosyasını ana veritabanına aktarıp kırpar (`PRAGMA wal_checkpoint(TRUNCATE)`). */
  walCheckpoint(): void;
  kapat(): void;
  readonly acik: boolean;
  /** Açık bir transaction var mı (tx içinde ya da elle BEGIN edilmiş; SQLite geri aldıysa false). */
  readonly islemde: boolean;
}

export interface DbSecenekleri {
  busyTimeoutMs?: number;
}

export function dbAc(yol: string, secenekler: DbSecenekleri = {}): Db {
  const bellek = yol === ':memory:';
  const once = bellek ? null : dbDosyasiHazirla(yol);
  const ham = new DatabaseSync(yol);
  try {
    // SQLite'ın açtığı dosya, denetlediğimiz dosya mı (arada yer değiştirme yok)?
    if (once !== null) {
      const sonra = lstatSync(yol);
      if (sonra.dev !== once.dev || sonra.ino !== once.ino) throw new Error(`DB dosyası açılırken değişti: ${yol}`);
    }
    ham.exec(`PRAGMA busy_timeout = ${Math.trunc(secenekler.busyTimeoutMs ?? 5000)}`);
    ham.exec('PRAGMA journal_mode = WAL'); // ':memory:' için 'memory' kalır
    ham.exec('PRAGMA foreign_keys = ON');
  } catch (hata) {
    ham.close();
    throw hata;
  }
  return new SqliteDb(ham);
}

class SqliteDb implements Db {
  readonly #ham: DatabaseSync;
  readonly #onbellek = new Map<string, StatementSync>();
  #derinlik = 0;
  #kapali = false;

  constructor(ham: DatabaseSync) {
    this.#ham = ham;
  }

  get acik(): boolean {
    return !this.#kapali;
  }

  get islemde(): boolean {
    return !this.#kapali && this.#ham.isTransaction;
  }

  exec(sql: string): void {
    this.#ham.exec(sql);
  }

  get<T extends object = Satir>(sql: string, ...params: SqlGirdi[]): T | undefined {
    return this.#hazirla(sql).get(...params) as T | undefined;
  }

  all<T extends object = Satir>(sql: string, ...params: SqlGirdi[]): T[] {
    return this.#hazirla(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SqlGirdi[]): CalistirSonucu {
    const s = this.#hazirla(sql).run(...params);
    return { changes: Number(s.changes), lastInsertRowid: Number(s.lastInsertRowid) };
  }

  tx<T>(fn: () => T): T {
    const derinlik = this.#derinlik;
    const ad = `sp_${derinlik}`;
    this.#ham.exec(derinlik === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${ad}`);
    this.#derinlik++;
    let sonuc: T;
    try {
      sonuc = fn();
      if (sonucPromiseMi(sonuc)) throw new Error('tx senkron olmalı; Promise döndüren fn desteklenmez');
    } catch (hata) {
      this.#derinlik--;
      this.#geriAl(derinlik, ad);
      throw hata;
    }
    this.#derinlik--;
    try {
      this.#ham.exec(derinlik === 0 ? 'COMMIT' : `RELEASE ${ad}`);
    } catch (hata) {
      this.#geriAl(derinlik, ad);
      throw hata;
    }
    return sonuc;
  }

  /** Yedek önce 0600 geçici dosyaya alınır, sonra atomik olarak yerine taşınır. */
  async backup(hedefYol: string): Promise<void> {
    const gecici = `${hedefYol}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    // 'wx': var olan dosyanın/bağın üzerine yazma; dosya 0600 doğar.
    await (await open(gecici, 'wx', DOSYA_MODU)).close();
    try {
      await sqliteYedek(this.#ham, gecici);
      await chmod(gecici, DOSYA_MODU);
      await rename(gecici, hedefYol);
    } catch (hata) {
      await rm(gecici, { force: true });
      throw hata;
    }
  }

  walCheckpoint(): void {
    if (this.#kapali || this.islemde) return;
    this.#ham.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  kapat(): void {
    if (this.#kapali) return;
    this.#kapali = true;
    this.#onbellek.clear();
    this.#ham.close();
  }

  #geriAl(derinlik: number, ad: string): void {
    // Hata zaten fırlatılıyor; geri alma hatası onu gölgelemesin.
    try {
      if (derinlik === 0) {
        if (this.#ham.isTransaction) this.#ham.exec('ROLLBACK');
      } else {
        this.#ham.exec(`ROLLBACK TO ${ad}`);
        this.#ham.exec(`RELEASE ${ad}`);
      }
    } catch {
      // bağlantı bozulduysa üst katman kapatır
    }
  }

  #hazirla(sql: string): StatementSync {
    let s = this.#onbellek.get(sql);
    if (s === undefined) {
      s = this.#ham.prepare(sql);
      this.#onbellek.set(sql, s);
    }
    return s;
  }
}

function sonucPromiseMi(deger: unknown): boolean {
  return (
    typeof deger === 'object' &&
    deger !== null &&
    'then' in deger &&
    typeof (deger as { then: unknown }).then === 'function'
  );
}

const DOSYA_MODU = 0o600;
const YAN_DOSYALAR = ['', '-wal', '-shm', '-journal'];

/**
 * DB ve yan dosyalarını açmadan önce denetler: sembolik bağ değil, düz dosya, sahibi bu
 * kullanıcı; izin bağ izlemeyen tanıtıcı üzerinden 0600. Yoksa 0600 ile `O_EXCL` oluşturur.
 */
export function dbDosyasiHazirla(yol: string): Stats {
  for (const ek of YAN_DOSYALAR) {
    const dosya = `${yol}${ek}`;
    let bilgi: Stats | null = null;
    try {
      bilgi = lstatSync(dosya);
    } catch (hata) {
      if ((hata as NodeJS.ErrnoException).code !== 'ENOENT') throw hata;
    }
    if (bilgi === null) {
      if (ek !== '') continue;
      closeSync(openSync(dosya, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, DOSYA_MODU));
    } else {
      dosyaDogrula(dosya, bilgi);
    }
    const fd = openSync(dosya, constants.O_RDWR | constants.O_NOFOLLOW);
    try {
      const fdBilgi = fstatSync(fd);
      dosyaDogrula(dosya, fdBilgi);
      if ((fdBilgi.mode & 0o777) !== DOSYA_MODU) fchmodSync(fd, DOSYA_MODU);
    } finally {
      closeSync(fd);
    }
  }
  return lstatSync(yol);
}

function dosyaDogrula(dosya: string, bilgi: Stats): void {
  if (bilgi.isSymbolicLink()) throw new Error(`DB yolu sembolik bağ: ${dosya}`);
  if (!bilgi.isFile()) throw new Error(`DB yolu düz dosya değil: ${dosya}`);
  const uid = process.getuid?.();
  if (uid !== undefined && bilgi.uid !== uid) throw new Error(`DB dosyası başka kullanıcıya ait: ${dosya}`);
}

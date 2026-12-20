import { chmod, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../src/db.js';

let dizin: string;
let db: Db;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oh-'));
  db = dbAc(join(dizin, 'ofis.db'), { busyTimeoutMs: 1234 });
  db.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, ad TEXT NOT NULL UNIQUE)');
});

afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

const sayi = (): number => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM t')?.n ?? -1;

describe('db', () => {
  it('WAL, foreign_keys ve busy_timeout açık', () => {
    expect(db.get('PRAGMA journal_mode')).toEqual({ journal_mode: 'wal' });
    expect(db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(db.get('PRAGMA busy_timeout')).toEqual({ timeout: 1234 });
  });

  it('run / get / all', () => {
    expect(db.run('INSERT INTO t(ad) VALUES (?)', 'a')).toEqual({ changes: 1, lastInsertRowid: 1 });
    db.run('INSERT INTO t(ad) VALUES (?)', 'b');
    expect(db.get<{ ad: string }>('SELECT ad FROM t WHERE id = ?', 2)).toEqual({ ad: 'b' });
    expect(db.get('SELECT ad FROM t WHERE id = ?', 99)).toBeUndefined();
    expect(db.all('SELECT ad FROM t ORDER BY id')).toEqual([{ ad: 'a' }, { ad: 'b' }]);
  });

  it('tx hata fırlatınca geri alınır', () => {
    expect(() =>
      db.tx(() => {
        db.run('INSERT INTO t(ad) VALUES (?)', 'a');
        db.run('INSERT INTO t(ad) VALUES (?)', 'b');
        throw new Error('patladı');
      }),
    ).toThrow('patladı');
    expect(sayi()).toBe(0);
  });

  it('tx SQL hatasında da geri alınır ve sonuç döndürür', () => {
    expect(() =>
      db.tx(() => {
        db.run('INSERT INTO t(ad) VALUES (?)', 'a');
        db.run('INSERT INTO t(ad) VALUES (?)', 'a'); // UNIQUE ihlali
      }),
    ).toThrow();
    expect(sayi()).toBe(0);
    expect(db.tx(() => db.run('INSERT INTO t(ad) VALUES (?)', 'c').changes)).toBe(1);
    expect(sayi()).toBe(1);
  });

  it('iç içe tx savepoint olur: iç hata yalnız içi geri alır', () => {
    db.tx(() => {
      db.run('INSERT INTO t(ad) VALUES (?)', 'dis');
      expect(() =>
        db.tx(() => {
          db.run('INSERT INTO t(ad) VALUES (?)', 'ic');
          throw new Error('ic');
        }),
      ).toThrow('ic');
      db.tx(() => db.run('INSERT INTO t(ad) VALUES (?)', 'ic2'));
    });
    expect(db.all('SELECT ad FROM t ORDER BY id')).toEqual([{ ad: 'dis' }, { ad: 'ic2' }]);
  });

  it('dış tx hata verirse iç savepoint’ler de geri alınır', () => {
    expect(() =>
      db.tx(() => {
        db.tx(() => db.run('INSERT INTO t(ad) VALUES (?)', 'ic'));
        throw new Error('dis');
      }),
    ).toThrow('dis');
    expect(sayi()).toBe(0);
  });

  it('Promise döndüren tx reddedilir ve geri alınır', () => {
    expect(() =>
      db.tx(() => {
        db.run('INSERT INTO t(ad) VALUES (?)', 'a');
        return Promise.resolve(1);
      }),
    ).toThrow(/senkron/);
    expect(sayi()).toBe(0);
  });

  it('backup okunabilir bir kopya üretir', async () => {
    db.run('INSERT INTO t(ad) VALUES (?)', 'yedek');
    const hedef = join(dizin, 'yedek.db');
    await db.backup(hedef);
    const kopya = dbAc(hedef);
    expect(kopya.all('SELECT ad FROM t')).toEqual([{ ad: 'yedek' }]);
    kopya.kapat();
  });

  it('backup gevşek umask’ta da 0600 yazar, var olan yedeğin yerine atomik geçer, geçici dosya bırakmaz', async () => {
    const eski = process.umask(0o022);
    try {
      const hedef = join(dizin, 'gunluk.db');
      await writeFile(hedef, 'eski yedek');
      await chmod(hedef, 0o644);
      db.run('INSERT INTO t(ad) VALUES (?)', 'v1');
      await db.backup(hedef);
      expect((await stat(hedef)).mode & 0o777).toBe(0o600);
      const kopya = dbAc(hedef);
      expect(kopya.all('SELECT ad FROM t')).toEqual([{ ad: 'v1' }]);
      kopya.kapat();
      expect((await readdir(dizin)).filter((d) => d.endsWith('.tmp'))).toEqual([]);
    } finally {
      process.umask(eski);
    }
  });

  it('yeni DB dosyası 0600 doğar; gevşek izinli var olan DB 0600’e çekilir', async () => {
    const yeni = dbAc(join(dizin, 'yeni.db'));
    yeni.kapat();
    expect((await stat(join(dizin, 'yeni.db'))).mode & 0o777).toBe(0o600);
    await chmod(join(dizin, 'yeni.db'), 0o644);
    dbAc(join(dizin, 'yeni.db')).kapat();
    expect((await stat(join(dizin, 'yeni.db'))).mode & 0o777).toBe(0o600);
  });

  it('sembolik bağlı DB ya da yan dosya açılmaz ve hedefin izni değişmez', async () => {
    const hedef = join(dizin, 'baska-kullanici.db');
    await writeFile(hedef, '');
    await chmod(hedef, 0o644);
    const bag = join(dizin, 'bagli.db');
    await symlink(hedef, bag);
    expect(() => dbAc(bag)).toThrow(/sembolik/);
    expect((await stat(hedef)).mode & 0o777).toBe(0o644);
    const wal = join(dizin, 'walli.db');
    await symlink(hedef, `${wal}-wal`);
    expect(() => dbAc(wal)).toThrow(/sembolik/);
    expect((await stat(hedef)).mode & 0o777).toBe(0o644);
  });

  it('düz dosya olmayan DB yolu reddedilir', () => {
    expect(() => dbAc(dizin)).toThrow(/düz dosya/);
  });

  it('kapat tekrar çağrılabilir', () => {
    db.kapat();
    db.kapat();
    expect(db.acik).toBe(false);
  });
});

// UyanikTut: aktif koşuda macOS caffeinate yaşam döngüsü, durum/ayar/platform süzgeci (sahte spawn).
import type { OfisYaml } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { UyanikTut, type UyanikBaslatici, type UyanikCocuk } from '../../src/surec/uyanikTut.js';
import { testDb } from '../orkestrasyon/yardimci.js';

const dbler: Db[] = [];
afterEach(() => {
  for (const db of dbler.splice(0)) db.kapat();
});

function acDb(): Db {
  const db = testDb();
  dbler.push(db);
  return db;
}

function kosuEkle(db: Db, id: string, status: string): void {
  db.run(
    "INSERT OR IGNORE INTO task (id, created_at, source, prompt, target, status, sensitivity) VALUES ('t1', 1000, 'kullanici', 'p', 'yazar', 'suruyor', 'is')",
  );
  db.run(
    "INSERT OR IGNORE INTO step (id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 't1', 0, 'yazar', 'i', 'suruyor')",
  );
  db.run(
    `INSERT INTO run (id, step_id, attempt, provider, account_id, cwd, config_hash, status)
     VALUES (?, 's1', ?, 'claude', 'h1', '/tmp', 'hash', ?)`,
    id,
    Math.floor(Math.random() * 100_000) + 1,
    status,
  );
}

interface SahteCocukKaydi {
  komut: string;
  argumanlar: string[];
  olduruldu: number;
  cikisTetikle(): void;
}

function sahteBaslatici() {
  const kayitlar: SahteCocukKaydi[] = [];
  const baslat: UyanikBaslatici = (komut, argumanlar): UyanikCocuk => {
    const cikisDinleyiciler: Array<() => void> = [];
    const kayit: SahteCocukKaydi = {
      komut,
      argumanlar,
      olduruldu: 0,
      cikisTetikle: () => {
        for (const fn of cikisDinleyiciler.splice(0)) fn();
      },
    };
    kayitlar.push(kayit);
    return {
      kill: () => { kayit.olduruldu += 1; },
      on: (_olay, fn) => { cikisDinleyiciler.push(fn); },
    };
  };
  return { baslat, kayitlar };
}

function yaml(uyanikTut?: boolean): OfisYaml {
  return {
    surum: 4,
    ofis: { ad: 'Test', ...(uyanikTut === undefined ? {} : { uyanikTut }) },
    kurumlar: { meanval: { ad: 'Meanval' } },
  } as OfisYaml;
}

describe('UyanikTut', () => {
  it('aktif koşuda (basliyor/calisiyor/onay_bekliyor) tek kez başlatır, bitince kill çağırır', () => {
    const db = acDb();
    const { baslat, kayitlar } = sahteBaslatici();
    const u = new UyanikTut({ db, etkin: () => yaml(), pid: 4321, platform: 'darwin', baslat, log: () => undefined });

    u.denetle();
    expect(kayitlar).toHaveLength(0);

    kosuEkle(db, 'r1', 'basliyor');
    u.denetle();
    u.denetle();
    expect(kayitlar).toHaveLength(1);
    expect(kayitlar[0]?.komut).toBe('/usr/bin/caffeinate');
    expect(kayitlar[0]?.argumanlar).toEqual(['-i', '-w', '4321']);
    expect(kayitlar[0]?.olduruldu).toBe(0);

    db.run("UPDATE run SET status = 'calisiyor' WHERE id = 'r1'");
    u.denetle();
    db.run("UPDATE run SET status = 'onay_bekliyor' WHERE id = 'r1'");
    u.denetle();
    expect(kayitlar).toHaveLength(1);
    expect(kayitlar[0]?.olduruldu).toBe(0);

    db.run("UPDATE run SET status = 'bitti' WHERE id = 'r1'");
    u.denetle();
    expect(kayitlar[0]?.olduruldu).toBe(1);

    // İkinci denetle artık çocuk olmadığı için tekrar kill çağırmaz.
    u.denetle();
    expect(kayitlar[0]?.olduruldu).toBe(1);
  });

  it('limit_bekliyor ve kuyrukta koşular uyanık tutmaz', () => {
    const db = acDb();
    kosuEkle(db, 'r-limit', 'limit_bekliyor');
    kosuEkle(db, 'r-kuyruk', 'kuyrukta');
    const { baslat, kayitlar } = sahteBaslatici();
    const u = new UyanikTut({ db, etkin: () => yaml(), pid: 100, platform: 'darwin', baslat, log: () => undefined });

    u.denetle();
    expect(kayitlar).toHaveLength(0);

    // Çalışan koşu limit_bekliyor olunca bırakılır.
    kosuEkle(db, 'r-calis', 'calisiyor');
    u.denetle();
    expect(kayitlar).toHaveLength(1);
    db.run("UPDATE run SET status = 'limit_bekliyor' WHERE id = 'r-calis'");
    u.denetle();
    expect(kayitlar[0]?.olduruldu).toBe(1);
  });

  it('ofis.uyanikTut false iken başlatmaz ve açıksa kapatır', () => {
    const db = acDb();
    kosuEkle(db, 'r1', 'calisiyor');
    let ayar: OfisYaml | null = yaml(false);
    const { baslat, kayitlar } = sahteBaslatici();
    const u = new UyanikTut({ db, etkin: () => ayar, pid: 100, platform: 'darwin', baslat, log: () => undefined });

    u.denetle();
    expect(kayitlar).toHaveLength(0);

    ayar = null;
    u.denetle();
    expect(kayitlar).toHaveLength(1);

    ayar = yaml(false);
    u.denetle();
    expect(kayitlar[0]?.olduruldu).toBe(1);
  });

  it('darwin dışı platformlarda hiç başlatmaz', () => {
    const db = acDb();
    kosuEkle(db, 'r1', 'calisiyor');
    const { baslat, kayitlar } = sahteBaslatici();
    for (const platform of ['linux', 'win32'] as const) {
      const u = new UyanikTut({ db, etkin: () => yaml(true), pid: 100, platform, baslat, log: () => undefined });
      u.denetle();
    }
    expect(kayitlar).toHaveLength(0);
  });

  it('çocuk kendiliğinden çıkınca tutamaç sıfırlanır ve sonraki denetle yeniden başlatır', () => {
    const db = acDb();
    kosuEkle(db, 'r1', 'calisiyor');
    const { baslat, kayitlar } = sahteBaslatici();
    const u = new UyanikTut({ db, etkin: () => yaml(), pid: 777, platform: 'darwin', baslat, log: () => undefined });

    u.denetle();
    expect(kayitlar).toHaveLength(1);
    kayitlar[0]!.cikisTetikle();

    u.denetle();
    expect(kayitlar).toHaveLength(2);
    expect(kayitlar[0]?.olduruldu).toBe(0);
    expect(kayitlar[1]?.argumanlar).toEqual(['-i', '-w', '777']);
  });

  it('kapat() aktif çocuğu öldürür ve tekrar çağrılabilir', () => {
    const db = acDb();
    kosuEkle(db, 'r1', 'calisiyor');
    const { baslat, kayitlar } = sahteBaslatici();
    const u = new UyanikTut({ db, etkin: () => yaml(), pid: 99, platform: 'darwin', baslat, log: () => undefined });

    u.denetle();
    u.kapat();
    u.kapat();
    expect(kayitlar[0]?.olduruldu).toBe(1);
  });

  it('etkin ön planlı zsh kabuğu varken yalnız -i ile uyanık tutar; kabuk boşalınca kapatır', () => {
    const db = acDb();
    const { baslat, kayitlar } = sahteBaslatici();
    let kabukEtkin = 0;
    const u = new UyanikTut({
      db,
      etkin: () => yaml(),
      pid: 888,
      platform: 'darwin',
      baslat,
      log: () => undefined,
      etkinKabuk: () => kabukEtkin,
    });

    u.denetle();
    expect(kayitlar).toHaveLength(0);

    kabukEtkin = 1;
    u.denetle();
    expect(kayitlar).toHaveLength(1);
    expect(kayitlar[0]?.argumanlar).toEqual(['-i', '-w', '888']);

    kabukEtkin = 0;
    u.denetle();
    expect(kayitlar[0]?.olduruldu).toBe(1);
  });
});

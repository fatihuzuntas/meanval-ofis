import type { OfisYaml, Olay } from '@ofis/contracts';
import { RutinSonucuSemasi, RutinTetikYukuSemasi, SONUC_SOZLESMELERI } from '@ofis/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { orkestraRutinBaslaticisi } from '../../src/rutinler/baslatici.js';
import { launchAgentPlist } from '../../src/rutinler/launchAgent.js';
import { RutinServisi, type RutinSecenekleri } from '../../src/rutinler/servis.js';

const utc = (z: string) => Date.parse(`${z}Z`);
const DK = 60_000;
const SAAT = 3_600_000;
const GUN0 = utc('2026-11-22T06:00:00'); // 09:00 İstanbul

type Rutin = NonNullable<OfisYaml['rutinler']>[number];
function yaml(rutinler: Rutin[]): OfisYaml {
  return { rutinler } as unknown as OfisYaml;
}
const rutin = (ek: Partial<Rutin> = {}): Rutin => ({ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'yazar', etkin: true, ...ek });

let db: Db;
let olaylar: Olay[];
let baslat: ReturnType<typeof vi.fn<(g: { rutinId: string }) => Promise<{ gorevId: string }>>>;
let veri: OfisYaml;
let n: number;
let an = 0;

async function tikle(s: RutinServisi, t: number): Promise<void> {
  an = t;
  await s.tik({ simdi: t });
}
/** Yeni rutin ilk kez görülür (taban çizgisi), ardından tetik anı gelir. */
async function ilkTetik(s: RutinServisi): Promise<void> {
  await tikle(s, GUN0 - DK);
  await tikle(s, GUN0 + 10_000);
}

function kur(ek: Partial<RutinSecenekleri> = {}): RutinServisi {
  return new RutinServisi({ db, etkin: () => veri, olayYaz: (o) => olaylar.push(o), baslat, saat: () => an, ...ek });
}
function satirlar(): { scheduled_for: number; outcome: string }[] {
  return db.all('SELECT scheduled_for, outcome FROM routine_fire ORDER BY scheduled_for');
}

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  olaylar = [];
  n = 0;
  baslat = vi.fn(async () => ({ gorevId: `g${++n}` }));
  veri = yaml([rutin()]);
});

describe('tetik ve telafi', () => {
  it('zamanında tetik bir kez başlatır; tekrar tik çift tetik üretmez', async () => {
    const s = kur();
    await tikle(s, GUN0 - DK);
    await tikle(s, GUN0 + 30_000);
    await tikle(s, GUN0 + 90_000);
    expect(baslat).toHaveBeenCalledTimes(1);
    expect(satirlar()).toEqual([{ scheduled_for: GUN0, outcome: 'calisti' }]);
    expect(olaylar.map((o) => (o as { durum?: string }).durum)).toEqual(['calisti']);
  });

  it('M11 kabul 1: 3 gün kapalı kalma tek telafi kartı üretir; çift tetikleme yok', async () => {
    let s = kur();
    await ilkTetik(s);
    expect(baslat).toHaveBeenCalledTimes(1);
    // 3 gün kapalı; host yeniden açılır (yeni örnek, aynı DB).
    s = kur();
    const donus = GUN0 + 3 * 24 * SAAT + 10 * DK;
    await tikle(s, donus);
    await tikle(s, donus + DK);
    await tikle(s, donus + 2 * DK);
    expect(baslat).toHaveBeenCalledTimes(1);
    const bekleyen = satirlar().filter((r) => r.outcome === 'bekliyor');
    expect(bekleyen).toEqual([{ scheduled_for: GUN0 + 3 * 24 * SAAT, outcome: 'bekliyor' }]);
    expect(satirlar()).toHaveLength(2);
    const tetik = olaylar.filter((o) => (o as { durum?: string }).durum === 'bekliyor');
    expect(tetik).toHaveLength(1);
    const yuk = { ...(tetik[0] as Record<string, unknown>) };
    delete yuk.type;
    delete yuk.ts;
    expect(RutinTetikYukuSemasi.safeParse(yuk).success).toBe(true);
  });

  it('telafi kartı: calistir bir kez başlatır, ikinci karar telafi_yok', async () => {
    let s = kur();
    await ilkTetik(s);
    s = kur();
    const zaman = GUN0 + 2 * 24 * SAAT;
    await tikle(s, zaman + 20 * DK);
    expect(s.liste().rutinler[0]?.bekleyenZaman).toBe(zaman);
    const sonuc = await s.calistir({ rutinId: 'sabah', zaman });
    expect(RutinSonucuSemasi.safeParse(sonuc).success).toBe(true);
    expect(sonuc).toMatchObject({ durum: 'calisti', gorevId: 'g2' });
    expect(baslat).toHaveBeenCalledTimes(2);
    await expect(s.calistir({ rutinId: 'sabah', zaman })).rejects.toMatchObject({ kod: 'telafi_yok' });
    expect(() => s.atla({ rutinId: 'sabah', zaman })).toThrow(IpcHatasi);
    expect(s.liste().rutinler[0]?.bekleyenZaman).toBeNull();
  });

  it('telafi kartı: atla hiçbir şey başlatmaz', async () => {
    let s = kur();
    await ilkTetik(s);
    s = kur();
    const zaman = GUN0 + 2 * 24 * SAAT;
    await tikle(s, zaman + 20 * DK);
    expect(s.atla({ rutinId: 'sabah', zaman })).toMatchObject({ durum: 'atlandi' });
    expect(baslat).toHaveBeenCalledTimes(1);
    expect(satirlar().every((r) => r.outcome !== 'bekliyor')).toBe(true);
  });

  it('yeni telafi eski karar bekleyen kartı birleştirir (tek kart)', async () => {
    let s = kur();
    await ilkTetik(s);
    s = kur();
    await tikle(s, GUN0 + 2 * 24 * SAAT + 20 * DK);
    s = kur();
    await tikle(s, GUN0 + 5 * 24 * SAAT + 20 * DK);
    expect(satirlar().filter((r) => r.outcome === 'bekliyor')).toHaveLength(1);
  });

  it("telafi: 'calistir' politikası kaçanları tek başlatmada toplar, 'atla' kart bırakmaz", async () => {
    veri = yaml([rutin({ telafi: 'calistir' })]);
    let s = kur();
    await ilkTetik(s);
    s = kur();
    await tikle(s, GUN0 + 3 * 24 * SAAT + 20 * DK);
    expect(baslat).toHaveBeenCalledTimes(2);
    veri = yaml([rutin({ id: 'b', telafi: 'atla' })]);
    s = kur();
    await ilkTetik(s);
    baslat.mockClear();
    s = kur();
    await tikle(s, GUN0 + 3 * 24 * SAAT + 20 * DK);
    expect(baslat).not.toHaveBeenCalled();
    expect(satirlar().filter((r) => r.outcome === 'bekliyor')).toHaveLength(0);
  });
});

describe('kapalı gelir ve tavanlar', () => {
  it('M11 kabul 2: rutinler kapalıyken 24 saat ileri sarma sağlayıcı süreci başlatmaz', async () => {
    for (const etkin of [undefined, false] as const) {
      veri = yaml([rutin(etkin === undefined ? { etkin: undefined } : { etkin })]);
      const s = kur();
      for (let t = GUN0 - 2 * SAAT; t <= GUN0 + 22 * SAAT; t += DK) await tikle(s, t);
    }
    expect(baslat).not.toHaveBeenCalled();
    expect(satirlar()).toEqual([]);
    expect(olaylar).toEqual([]);
  });

  it('D7 servis.ts:97: ilk görülme kalıcıdır; ilk saatten önce kapanıp sonra açılan host telafi kartı üretir', async () => {
    let s = kur();
    await tikle(s, GUN0 - 30 * DK); // etkin rutin ilk kez görülür, tetikten önce host kapanır
    s = kur();
    await tikle(s, GUN0 + 5 * SAAT);
    expect(satirlar()).toEqual([{ scheduled_for: GUN0, outcome: 'bekliyor' }]);
    expect(baslat).not.toHaveBeenCalled();
  });

  it('kapalıyken geçen dönem açılınca telafi sayılmaz', async () => {
    veri = yaml([rutin({ etkin: false })]);
    const s = kur();
    await ilkTetik(s);
    await tikle(s, GUN0 + 2 * 24 * SAAT);
    veri = yaml([rutin({ etkin: true })]);
    await tikle(s, GUN0 + 2 * 24 * SAAT + DK);
    expect(baslat).not.toHaveBeenCalled();
    expect(satirlar()).toEqual([]);
  });

  it('rutin günlük tavanı dolunca tetik atlanır', async () => {
    const s = kur({ gunlukTavan: 0 });
    await ilkTetik(s);
    expect(baslat).not.toHaveBeenCalled();
    expect(satirlar()).toEqual([{ scheduled_for: GUN0, outcome: 'atlandi' }]);
    expect(olaylar[0]).toMatchObject({ durum: 'atlandi', neden: 'rutin_tavan' });
  });

  it('kota kapısı (ofis_dur) başlatmayı engeller: atlandı + neden kodu, çift deneme yok', async () => {
    baslat.mockRejectedValue(new IpcHatasi('ofis_dur', 'GIZLI'));
    const s = kur();
    await ilkTetik(s);
    await tikle(s, GUN0 + 70_000);
    expect(baslat).toHaveBeenCalledTimes(1);
    expect(olaylar[0]).toMatchObject({ durum: 'atlandi', neden: 'ofis_dur' });
    expect(JSON.stringify(olaylar)).not.toContain('GIZLI');
  });

  it('manuel calistir kapıda reddedilirse kart bekler', async () => {
    let s = kur();
    await ilkTetik(s);
    s = kur();
    const zaman = GUN0 + 2 * 24 * SAAT;
    await tikle(s, zaman + 20 * DK);
    baslat.mockRejectedValueOnce(new IpcHatasi('gunluk_tavan', 'x'));
    await expect(s.calistir({ rutinId: 'sabah', zaman })).rejects.toMatchObject({ kod: 'gunluk_tavan' });
    expect(s.liste().rutinler[0]?.bekleyenZaman).toBe(zaman);
  });
});

describe('köprü, sözleşme, LaunchAgent', () => {
  /** Orkestra gibi: görev satırı + `txIcinde` aynı işlemde. */
  const sahteOrkestra = (id: string) => vi.fn(async (p: { calisanId: string; prompt: string }, ek: { txIcinde?: (g: string) => void }) => {
    db.tx(() => {
      db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES (?, 1, 'kullanici', ?, ?, 'suruyor')", id, p.prompt, p.calisanId);
      ek.txIcinde?.(id);
    });
    return { gorevId: id };
  });

  it('orkestra köprüsü yineDeCalistir vermez ve görev kaynağını rutin yapar', async () => {
    db.run("INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('sabah', ?, NULL, 'bekliyor')", GUN0);
    const olustur = sahteOrkestra('g9');
    const b = orkestraRutinBaslaticisi({ olustur }, db);
    await expect(b({ rutinId: 'sabah', calisanId: 'yazar', zaman: GUN0 })).resolves.toEqual({ gorevId: 'g9' });
    expect(olustur.mock.calls[0]?.[0]).not.toHaveProperty('yineDeCalistir');
    expect(db.get<{ source: string }>("SELECT source FROM task WHERE id = 'g9'")?.source).toBe('rutin');
    // D7 servis.ts:82: tetik kaydı görevle aynı işlemde bağlanır (çökme penceresi yok).
    expect(db.get("SELECT outcome, task_id FROM routine_fire WHERE routine_id = 'sabah'")).toEqual({ outcome: 'calisti', task_id: 'g9' });
  });

  it('D7 servis.ts:82: tetik zaten bir göreve bağlıysa ikinci görev geri alınır (çift iş yok)', async () => {
    db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g1', 1, 'rutin', 'p', 'yazar', 'suruyor')");
    db.run("INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('sabah', ?, 'g1', 'calisti')", GUN0);
    const b = orkestraRutinBaslaticisi({ olustur: sahteOrkestra('g2') }, db);
    await expect(b({ rutinId: 'sabah', calisanId: 'yazar', zaman: GUN0 })).rejects.toMatchObject({ kod: 'telafi_yok' });
    expect(db.all('SELECT id FROM task')).toEqual([{ id: 'g1' }]);
  });

  it('contracts: rutin metotlarının sonuç sözleşmesi tanımlı', () => {
    for (const m of ['rutin.calistir', 'rutin.atla', 'rutin.liste'] as const) expect(SONUC_SOZLESMELERI[m]).toBeDefined();
  });

  it('LaunchAgent plist: RunAtLoad var, KeepAlive yok, XML kaçışlı', () => {
    const p = launchAgentPlist({ nodeYolu: '/usr/local/bin/node', hostYolu: '/a&b/host.js', logDizini: '/tmp/log' });
    expect(p).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(p).not.toContain('KeepAlive');
    expect(p).toContain('/a&amp;b/host.js');
    expect(() => launchAgentPlist({ nodeYolu: 'node', hostYolu: '/h', logDizini: '/l' })).toThrow(RangeError);
  });
});

describe('son başlatılan iş özeti', () => {
  const gorev = (id: string, durum: string) => db.run(
    "INSERT INTO task(id, created_at, source, prompt, target, status) VALUES (?, 5000, 'rutin', 'p', 'yazar', ?)", id, durum);
  const cikti = (id: string, gorevId: string, adim: string) => {
    db.run("INSERT OR IGNORE INTO step(id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, 0, 'yazar', 'i', 'bitti')", adim, gorevId);
    db.run(`INSERT OR IGNORE INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
      VALUES (?, ?, 1, 'demo', 'a', '/', 'h', 'bitti')`, `r-${id}`, adim);
    db.run(`INSERT INTO artifact(id, run_id, kind, local_path, mime, size, hash, provider, created_at)
      VALUES (?, ?, 'other', '/x', 'text/plain', 1, ?, 'demo', 1)`, id, `r-${id}`, 'a'.repeat(64));
  };

  it('yeni servis aynı DB ile son işi okur; sonraki atlama gölgelemez; çıktılar toplanır', async () => {
    gorev('g1', 'bitti');
    cikti('a1', 'g1', 's1');
    cikti('a2', 'g1', 's1');
    db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
      VALUES ('r2', 's1', 2, 'demo', 'a', '/', 'h', 'bitti')`);
    db.run(`INSERT INTO artifact(id, run_id, kind, local_path, mime, size, hash, provider, created_at)
      VALUES ('a3', 'r2', 'other', '/y', 'text/plain', 1, ?, 'demo', 1)`, 'b'.repeat(64));
    db.run("INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('sabah', ?, 'g1', 'calisti')", GUN0);
    db.run("INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('sabah', ?, NULL, 'atlandi')", GUN0 + 5 * DK);
    db.run("INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('sabah', ?, NULL, 'bekliyor')", GUN0 + 9 * DK);
    an = GUN0 + SAAT;
    const k = kur().liste().rutinler[0];
    expect(k?.sonIs).toEqual({ zaman: 5000, durum: 'bitti', ciktiSayisi: 3 });
  });

  it('hiç iş başlatmamış rutinde sonIs yok; sıfır çıktı 0 döner', () => {
    an = GUN0;
    expect(kur().liste().rutinler[0]).not.toHaveProperty('sonIs');
    gorev('g2', 'suruyor');
    db.run("INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('sabah', ?, 'g2', 'calisti')", GUN0);
    expect(kur().liste().rutinler[0]?.sonIs).toEqual({ zaman: 5000, durum: 'suruyor', ciktiSayisi: 0 });
  });
});

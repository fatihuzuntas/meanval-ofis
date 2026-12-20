// ikiEkranKur: olay aboneliği → görev/onay Mac bildirimi + uyanık tutma denetimi; durdurucu temizler.
import { MacBildirimCercevesiSemasi, type OfisYaml } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ikiEkranKur } from '../../src/baslat/ikiEkran.js';
import { MacKanali, type MacBaglantisi } from '../../src/bildirim/macKanali.js';
import type { Db } from '../../src/db.js';
import { OlayYazici } from '../../src/olayYazici.js';
import type { UyanikBaslatici, UyanikCocuk } from '../../src/surec/uyanikTut.js';
import { testDb } from '../orkestrasyon/yardimci.js';

const SIMDI = 1_700_000_000_000;

const dbler: Db[] = [];
const yazicilar: OlayYazici[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const y of yazicilar.splice(0)) y.kapat();
  for (const db of dbler.splice(0)) db.kapat();
});

function kur(sec: { aralikMs?: number } = {}) {
  const db = testDb();
  dbler.push(db);
  const yazici = new OlayYazici(db, { araMs: 5, hataOlunca: () => undefined });
  yazicilar.push(yazici);
  const cerceveler: Array<{ tur: string }> = [];
  const baglanti: MacBaglantisi = {
    baglantiNo: 1,
    cerceveGonder: (c) => { cerceveler.push(c); return true; },
    kapaninca: () => undefined,
  };
  const macKanali = new MacKanali({ kayitModuAcik: () => false, saat: () => SIMDI });
  macKanali.abone(baglanti);

  const cocuklar: Array<{ komut: string; argumanlar: string[]; olduruldu: number; cikis: () => void }> = [];
  const uyanikBaslat: UyanikBaslatici = (komut, argumanlar): UyanikCocuk => {
    const dinleyiciler: Array<() => void> = [];
    const kayit = {
      komut,
      argumanlar,
      olduruldu: 0,
      cikis: () => { for (const fn of dinleyiciler.splice(0)) fn(); },
    };
    cocuklar.push(kayit);
    return {
      kill: () => { kayit.olduruldu += 1; },
      on: (_olay, fn) => { dinleyiciler.push(fn); },
    };
  };

  const yaml = {
    surum: 4,
    ofis: { ad: 'Test' },
    kurumlar: { meanval: { ad: 'Meanval' } },
  } as OfisYaml;

  const servis = ikiEkranKur({
    db,
    yazici,
    macKanali,
    etkin: () => yaml,
    log: () => undefined,
    saat: () => SIMDI,
    dikis: { uyanikBaslat, platform: 'darwin', pid: 555, ...(sec.aralikMs === undefined ? {} : { aralikMs: sec.aralikMs }) },
  });

  return { db, yazici, cerceveler, cocuklar, servis };
}

function kosuEkle(db: Db, taskId: string, runId: string, status: string): void {
  db.run(
    "INSERT OR IGNORE INTO task (id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, 'kullanici', 'p', 'yazar', 'suruyor', 'is')",
    taskId,
    SIMDI,
  );
  db.run(
    "INSERT OR IGNORE INTO step (id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, 0, 'yazar', 'i', 'suruyor')",
    `step-${taskId}`,
    taskId,
  );
  db.run(
    `INSERT INTO run (id, step_id, attempt, provider, account_id, cwd, config_hash, status)
     VALUES (?, ?, 1, 'claude', 'h1', '/tmp', 'hash', ?)`,
    runId,
    `step-${taskId}`,
    status,
  );
}

describe('ikiEkranKur', () => {
  it('olaylar Mac bildirimi ve uyanık tutmayı tetikler; durdurucu aboneliği, aralığı ve çocuğu temizler', async () => {
    const { db, yazici, cerceveler, cocuklar, servis } = kur();
    const durdur = servis.baslat();
    // Host içi dinleyici: IPC abonesi sayılmaz.
    expect(yazici.aboneSayisi).toBe(0);
    expect(cocuklar).toHaveLength(0);

    // Koşu aktif olup `gorev.basladi` olayı gelince uyanık tutma başlar.
    kosuEkle(db, 'g1', 'r1', 'calisiyor');
    yazici.yaz({ type: 'gorev.basladi', ts: SIMDI, gorevId: 'g1', calisanId: 'yazar' });
    yazici.flush();
    expect(cocuklar).toHaveLength(1);
    expect(cocuklar[0]?.argumanlar).toEqual(['-i', '-w', '555']);

    // `onay.bekliyor` olayı nötr Mac bildirimi gönderir.
    yazici.onayYaz({ type: 'onay.bekliyor', ts: SIMDI, onayId: 'onay-1', gorevId: 'g1' });
    expect(cerceveler).toHaveLength(1);
    expect(MacBildirimCercevesiSemasi.parse(cerceveler[0]).yuk).toEqual({
      outboxId: 'onay:onay-1',
      tur: 'onay_bekliyor',
      eylemler: [],
    });

    // Koşu bitti + `gorev.bitti` olayı → Mac bildirimi + uyanık tutma kapatılır.
    db.run("UPDATE run SET status = 'bitti' WHERE id = 'r1'");
    yazici.yaz({ type: 'gorev.bitti', ts: SIMDI, gorevId: 'g1', calisanId: 'yazar' });
    yazici.flush();
    expect(cocuklar[0]?.olduruldu).toBe(1);
    expect(cerceveler).toHaveLength(2);
    expect(MacBildirimCercevesiSemasi.parse(cerceveler[1]).yuk).toEqual({
      outboxId: 'gorev-bitti:g1:1',
      tur: 'gorev_bitti',
      eylemler: [],
    });

    // Yeni aktif koşu + `adim.basladi` → yeniden uyanık tutma başlar, durdurucu öldürür.
    kosuEkle(db, 'g2', 'r2', 'calisiyor');
    yazici.yaz({ type: 'adim.basladi', ts: SIMDI, gorevId: 'g2', calisanId: 'yazar' });
    yazici.flush();
    expect(cocuklar).toHaveLength(2);

    await durdur();
    expect(yazici.aboneSayisi).toBe(0);
    expect(cocuklar[1]?.olduruldu).toBe(1);

    // Durdurulduktan sonraki olaylar artık işlenmez.
    yazici.onayYaz({ type: 'onay.bekliyor', ts: SIMDI, onayId: 'onay-sonra', gorevId: 'g2' });
    expect(cerceveler).toHaveLength(2);
  });

  it('açılışta ilk denetle çalışır ve periyodik aralık çıkan çocuğu yeniden başlatır', async () => {
    vi.useFakeTimers();
    const { db, cocuklar, servis } = kur({ aralikMs: 30_000 });
    kosuEkle(db, 'g1', 'r1', 'calisiyor');

    const durdur = servis.baslat();
    expect(cocuklar).toHaveLength(1);

    cocuklar[0]!.cikis();
    vi.advanceTimersByTime(30_000);
    expect(cocuklar).toHaveLength(2);

    await durdur();
    expect(cocuklar[1]?.olduruldu).toBe(1);

    // Aralık temizlendi: zaman ilerlese de yeni çocuk başlatılmaz.
    vi.advanceTimersByTime(60_000);
    expect(cocuklar).toHaveLength(2);
  });
});

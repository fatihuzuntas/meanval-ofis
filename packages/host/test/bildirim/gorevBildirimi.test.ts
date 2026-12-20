// GorevBildirimi: `onay.bekliyor` ve `gorev.bitti` olaylarında nötr Mac bildirimi, ayar süzgeci ve outboxId biçimi.
import { MacBildirimCercevesiSemasi, type KayitliOlay, type MacBildirimYuku, type OfisYaml } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { GorevBildirimi } from '../../src/bildirim/gorevBildirimi.js';
import { MacKanali, type MacBaglantisi } from '../../src/bildirim/macKanali.js';
import type { Db } from '../../src/db.js';
import { testDb } from '../orkestrasyon/yardimci.js';

const SIMDI = 1_700_000_000_000;
const ON_DK = 10 * 60_000;

const dbler: Db[] = [];
afterEach(() => {
  for (const db of dbler.splice(0)) db.kapat();
});

function acDb(): Db {
  const db = testDb();
  dbler.push(db);
  return db;
}

function gorevVeKosuEkle(db: Db, taskId: string, kosuSayisi: number, kaynak = 'kullanici'): void {
  db.run(
    "INSERT INTO task (id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, ?, 'Gizli prompt', 'yazar', 'bitti', 'is')",
    taskId,
    SIMDI,
    kaynak,
  );
  db.run(
    "INSERT INTO step (id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, 0, 'yazar', 'gizli-proje', 'Gizli talimat', 'bitti')",
    `step-${taskId}`,
    taskId,
  );
  for (let i = 1; i <= kosuSayisi; i++) {
    db.run(
      `INSERT INTO run (id, step_id, attempt, provider, account_id, cwd, config_hash, status)
       VALUES (?, ?, ?, 'claude', 'h1', '/tmp', 'hash', 'bitti')`,
      `run-${taskId}-${i}`,
      `step-${taskId}`,
      i,
    );
  }
}

function yaml(macBildirim?: { onay?: boolean; gorevBitti?: boolean }): OfisYaml {
  return {
    surum: 4,
    ofis: { ad: 'Test', ...(macBildirim === undefined ? {} : { macBildirim }) },
    kurumlar: { meanval: { ad: 'Meanval' } },
  } as OfisYaml;
}

function sahteMac() {
  const gonderilen: Array<{ yuk: MacBildirimYuku; gecerlilikBitisMs: number }> = [];
  return {
    gonderilen,
    mac: {
      gonder(yuk: MacBildirimYuku, gecerlilikBitisMs: number) {
        gonderilen.push({ yuk, gecerlilikBitisMs });
        return 'iletildi' as const;
      },
    },
  };
}

describe('GorevBildirimi', () => {
  it('onay.bekliyor olayında onayId ile nötr bildirim iter; onayId yoksa olay id kullanılır', () => {
    const db = acDb();
    const { mac, gonderilen } = sahteMac();
    const loglar: string[] = [];
    const gb = new GorevBildirimi({ mac, etkin: () => yaml(), db, saat: () => SIMDI, log: (s) => loglar.push(s) });

    gb.olay({
      id: 10,
      ts: SIMDI,
      type: 'onay.bekliyor',
      onayId: 'onay-abc',
      gorevId: 'g1',
      ozet: 'Gizli komut metni',
    } as KayitliOlay);

    gb.olay({
      id: 11,
      ts: SIMDI,
      type: 'onay.bekliyor',
      gorevId: 'g1',
    } as KayitliOlay);

    expect(gonderilen).toEqual([
      { yuk: { outboxId: 'onay:onay-abc', tur: 'onay_bekliyor', eylemler: [] }, gecerlilikBitisMs: SIMDI + ON_DK },
      { yuk: { outboxId: 'onay:11', tur: 'onay_bekliyor', eylemler: [] }, gecerlilikBitisMs: SIMDI + ON_DK },
    ]);
    for (const g of gonderilen) {
      expect(g.yuk.ad).toBeUndefined();
      expect('ad' in g.yuk).toBe(false);
    }
    expect(loglar).toEqual([]);
  });

  it('gorev.bitti olayında koşu sayısıyla outboxId üretir ve adsız nötr yük gönderir', () => {
    const db = acDb();
    gorevVeKosuEkle(db, 'gorev-42', 2);
    const { mac, gonderilen } = sahteMac();
    const gb = new GorevBildirimi({ mac, etkin: () => null, db, saat: () => SIMDI, log: () => undefined });

    gb.olay({
      id: 20,
      ts: SIMDI,
      type: 'gorev.bitti',
      gorevId: 'gorev-42',
      calisanId: 'yazar',
      projeId: 'gizli-proje',
    } as KayitliOlay);

    expect(gonderilen).toEqual([
      { yuk: { outboxId: 'gorev-bitti:gorev-42:2', tur: 'gorev_bitti', eylemler: [] }, gecerlilikBitisMs: SIMDI + ON_DK },
    ]);
    expect('ad' in gonderilen[0]!.yuk).toBe(false);
    expect(JSON.stringify(gonderilen)).not.toContain('gizli-proje');
    expect(JSON.stringify(gonderilen)).not.toContain('Gizli prompt');
  });

  it('gorev.bitti yalnız kullanıcı görevinde; rutin, demo ve bilinmeyen görev bildirim üretmez', () => {
    const db = acDb();
    gorevVeKosuEkle(db, 'rutin-1', 1, 'rutin');
    gorevVeKosuEkle(db, 'demo-1', 1, 'demo');
    const { mac, gonderilen } = sahteMac();
    const gb = new GorevBildirimi({ mac, etkin: () => yaml(), db, saat: () => SIMDI, log: () => undefined });
    for (const [i, gorevId] of ['rutin-1', 'demo-1', 'yok'].entries()) {
      gb.olay({ id: 30 + i, ts: SIMDI, type: 'gorev.bitti', gorevId, calisanId: 'yazar' } as KayitliOlay);
    }
    expect(gonderilen).toEqual([]);
  });

  it('ofis.macBildirim ayarları false iken yalnız ilgili tür bastırılır', () => {
    const db = acDb();
    gorevVeKosuEkle(db, 'g1', 1);
    const { mac, gonderilen } = sahteMac();
    let mevcut: OfisYaml | null = yaml({ onay: false, gorevBitti: true });
    const gb = new GorevBildirimi({ mac, etkin: () => mevcut, db, saat: () => SIMDI, log: () => undefined });

    gb.olay({ id: 1, ts: SIMDI, type: 'onay.bekliyor', onayId: 'o1' } as KayitliOlay);
    gb.olay({ id: 2, ts: SIMDI, type: 'gorev.bitti', gorevId: 'g1', calisanId: 'yazar' } as KayitliOlay);
    expect(gonderilen.map((g) => g.yuk.tur)).toEqual(['gorev_bitti']);

    gonderilen.length = 0;
    mevcut = yaml({ onay: true, gorevBitti: false });
    gb.olay({ id: 3, ts: SIMDI, type: 'onay.bekliyor', onayId: 'o2' } as KayitliOlay);
    gb.olay({ id: 4, ts: SIMDI, type: 'gorev.bitti', gorevId: 'g1', calisanId: 'yazar' } as KayitliOlay);
    expect(gonderilen.map((g) => g.yuk.tur)).toEqual(['onay_bekliyor']);
  });

  it('diğer olay türleri yoksayılır; hata fırlarsa yutulur ve loglanır', () => {
    const loglar: string[] = [];
    const { mac, gonderilen } = sahteMac();
    const gb = new GorevBildirimi({
      mac,
      etkin: () => yaml(),
      db: { get: () => { throw new Error('db hatası'); } },
      saat: () => SIMDI,
      log: (s) => loglar.push(s),
    });

    gb.olay({ id: 1, ts: SIMDI, type: 'gorev.basladi', gorevId: 'g1', calisanId: 'yazar' } as KayitliOlay);
    expect(gonderilen).toEqual([]);
    expect(loglar).toEqual([]);

    gb.olay({ id: 2, ts: SIMDI, type: 'gorev.bitti', gorevId: 'g1', calisanId: 'yazar' } as KayitliOlay);
    expect(gonderilen).toEqual([]);
    expect(loglar).toHaveLength(1);
  });

  it('gerçek MacKanali ile aynı outboxId ikinci kez itilmez (idempotent)', () => {
    const db = acDb();
    gorevVeKosuEkle(db, 'g9', 1);
    const cerceveler: Array<{ tur: string }> = [];
    const baglanti: MacBaglantisi = {
      baglantiNo: 1,
      cerceveGonder: (c) => { cerceveler.push(c); return true; },
      kapaninca: () => undefined,
    };
    const kanal = new MacKanali({ kayitModuAcik: () => false, saat: () => SIMDI });
    kanal.abone(baglanti);
    const gb = new GorevBildirimi({ mac: kanal, etkin: () => yaml(), db, saat: () => SIMDI, log: () => undefined });

    const olay = { id: 5, ts: SIMDI, type: 'gorev.bitti', gorevId: 'g9', calisanId: 'yazar' } as KayitliOlay;
    gb.olay(olay);
    gb.olay(olay);

    expect(cerceveler).toHaveLength(1);
    expect(MacBildirimCercevesiSemasi.parse(cerceveler[0]).yuk).toEqual({
      outboxId: 'gorev-bitti:g9:1',
      tur: 'gorev_bitti',
      eylemler: [],
    });
  });
});

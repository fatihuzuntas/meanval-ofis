import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sirKaydet, type Olay } from '@ofis/contracts';
import { dbAc, type Db } from '../src/db.js';
import { migrationUygula } from '../src/migrations/index.js';
import { DisIslemHatasi, OlayReddedildiHatasi, OlayYazici, type KayitliOlay } from '../src/olayYazici.js';

let dizin: string;
let ham: Db;
let db: Db;
let txSayisi: number;

/** Yalnız dış (BEGIN) transaction'ları sayan ince sarmalayıcı. */
function izle(d: Db): Db {
  let derinlik = 0;
  return {
    exec: (sql) => d.exec(sql),
    get: (sql, ...p) => d.get(sql, ...p),
    all: (sql, ...p) => d.all(sql, ...p),
    run: (sql, ...p) => d.run(sql, ...p),
    tx: (fn) => {
      if (derinlik === 0) txSayisi++;
      derinlik++;
      try {
        return d.tx(fn);
      } finally {
        derinlik--;
      }
    },
    backup: (yol) => d.backup(yol),
    walCheckpoint: () => d.walCheckpoint(),
    kapat: () => d.kapat(),
    get acik() {
      return d.acik;
    },
    get islemde() {
      return d.islemde;
    },
  };
}

const kosu = { provider: 'demo', accountId: 'hesap', runId: 'r', ts: 1000 } as const;
const metin = (seq: number, text = `m${seq}`): Olay => ({ ...kosu, type: 'text', seq, text });
const ofis = (type: Olay['type'], ek: Record<string, unknown> = {}): Olay =>
  ({ type, ts: 1000, ...ek }) as Olay;

const olaySayisi = (): number => ham.get<{ n: number }>('SELECT COUNT(*) AS n FROM event')?.n ?? -1;
const yukler = (): string[] => ham.all<{ payload: string }>('SELECT payload FROM event ORDER BY id').map((s) => s.payload);

beforeEach(async () => {
  vi.useFakeTimers();
  dizin = await mkdtemp(join(tmpdir(), 'oh-'));
  ham = dbAc(join(dizin, 'ofis.db'), { busyTimeoutMs: 20 });
  migrationUygula(ham);
  txSayisi = 0;
  db = izle(ham);
});

afterEach(async () => {
  vi.useRealTimers();
  ham.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('olay yazıcı — temel', () => {
  it('50 ms toplu yazım tek transaction’da birden çok olay yazar', () => {
    const y = new OlayYazici(db);
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    y.yaz(metin(1));
    y.yaz(metin(2));
    y.yaz(ofis('proje.durum', { kimlik: 'p1' }));
    vi.advanceTimersByTime(49);
    expect(olaySayisi()).toBe(0);
    expect(gelen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(olaySayisi()).toBe(3);
    expect(txSayisi).toBe(1);
    expect(gelen.map((o) => [o.id, o.type])).toEqual([
      [1, 'text'],
      [2, 'text'],
      [3, 'proje.durum'],
    ]);
    expect(gelen[0]).toMatchObject({ runId: 'r', seq: 1, text: 'm1' });
    expect(ham.get('SELECT run_id, seq FROM event WHERE id = 1')).toEqual({ run_id: 'r', seq: 1 });
    expect(y.sonOlayId()).toBe(3);
    expect(y.bekleyenSayisi).toBe(0);
  });

  it('geçersiz olay yazımda reddedilir; kuyruk etkilenmez', () => {
    const y = new OlayYazici(db);
    y.yaz(metin(1));
    expect(() => y.yaz({ type: 'bilinmeyen', ts: 1 } as unknown as Olay)).toThrow(OlayReddedildiHatasi);
    expect(() => y.yaz({ ...kosu, type: 'text', seq: -1, text: 'x' })).toThrow(OlayReddedildiHatasi);
    expect(y.bekleyenSayisi).toBe(1);
    y.flush();
    expect(olaySayisi()).toBe(1);
  });

  it('onay satırı yayından ÖNCE DB’dedir; bekleyen olaylar sırayla aynı transaction’da yazılır', () => {
    const y = new OlayYazici(db);
    y.yaz(ofis('gorev.olustu', { kimlik: 't1' }));
    const gorulen: { id: number; onayDbde: boolean; olayDbde: boolean }[] = [];
    y.abone(0, (o) => {
      gorulen.push({
        id: o.id,
        onayDbde: ham.get("SELECT id FROM approval WHERE id = 'ap1'") !== undefined,
        olayDbde: ham.get('SELECT id FROM event WHERE id = ?', o.id) !== undefined,
      });
    });
    const onay = y.onayYaz(ofis('onay.bekliyor', { kimlik: 'ap1' }), (d) => {
      d.run(
        "INSERT INTO approval(id, kind, summary, input_json, status, requested_at) VALUES ('ap1', 'dis_eylem', 'ö', '{}', 'bekliyor', 1)",
      );
    });
    expect(txSayisi).toBe(1);
    expect(onay.id).toBe(2);
    expect(gorulen).toEqual([
      { id: 1, onayDbde: true, olayDbde: true },
      { id: 2, onayDbde: true, olayDbde: true },
    ]);
    vi.advanceTimersByTime(100);
    expect(olaySayisi()).toBe(2);
  });

  it('abone afterEventId’den sonrasını yeniden oynatır, sonra canlı alır, tekrar etmez', () => {
    const y = new OlayYazici(db);
    for (let i = 1; i <= 4; i++) y.yaz(metin(i));
    y.flush();
    const gelen: number[] = [];
    const cik = y.abone(2, (o) => gelen.push(o.id));
    expect(gelen).toEqual([3, 4]);
    y.yaz(metin(5));
    vi.advanceTimersByTime(50);
    expect(gelen).toEqual([3, 4, 5]);
    cik();
    y.yaz(metin(6));
    y.flush();
    expect(gelen).toEqual([3, 4, 5]);
  });

  it('hata fırlatan abone düşürülür, diğerleri etkilenmez', () => {
    const y = new OlayYazici(db);
    const gelen: number[] = [];
    y.abone(0, () => {
      throw new Error('kötü abone');
    });
    y.abone(0, (o) => gelen.push(o.id));
    y.yaz(metin(1));
    y.flush();
    expect(gelen).toEqual([1]);
    expect(y.aboneSayisi).toBe(1);
  });

  it('kapanışta bekleyen olaylar flush edilir ve yeni yazım reddedilir', () => {
    const y = new OlayYazici(db);
    y.yaz(metin(1));
    y.yaz(metin(2));
    y.kapat();
    expect(olaySayisi()).toBe(2);
    expect(() => y.yaz(metin(3))).toThrow(/kapalı/);
    y.kapat();
  });
});

describe('olay yazıcı — hata yalıtımı (kuyruk yalnız commit sonrası boşalır)', () => {
  it('tek hatalı olay (UNIQUE) ayrılır; geçerli komşular yazılır ve hata bildirilir', () => {
    const hatalar: unknown[] = [];
    const y = new OlayYazici(db, { hataOlunca: (h) => hatalar.push(h) });
    y.yaz(metin(1));
    y.yaz(metin(1, 'yinelenen')); // UNIQUE(run_id, seq) ihlali
    y.yaz(metin(2));
    vi.advanceTimersByTime(50);
    expect(yukler().map((p) => (JSON.parse(p) as { text: string }).text)).toEqual(['m1', 'm2']);
    expect(hatalar).toHaveLength(1);
    expect(hatalar[0]).toBeInstanceOf(OlayReddedildiHatasi);
    expect(String(hatalar[0])).not.toContain('yinelenen');
    expect(y.bekleyenSayisi).toBe(0);
  });

  it('onayYaz ek yazımı başarısızsa onay yazılmaz ama bekleyen olaylar kaybolmaz', () => {
    const y = new OlayYazici(db);
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    y.yaz(metin(1));
    y.yaz(metin(2));
    expect(() =>
      y.onayYaz(ofis('onay.bekliyor', { kimlik: 'ap1' }), () => {
        throw new Error('approval yazılamadı');
      }),
    ).toThrow('approval yazılamadı');
    expect(olaySayisi()).toBe(0);
    expect(gelen).toEqual([]);
    expect(y.bekleyenSayisi).toBe(2);
    vi.advanceTimersByTime(200);
    expect(olaySayisi()).toBe(2);
    expect(gelen.map((o) => o.id)).toEqual([1, 2]);
  });

  it('geçici hata (SQLITE_BUSY) partiyi kuyruğa iade eder; kilit kalkınca yazılır', () => {
    const hatalar: unknown[] = [];
    const y = new OlayYazici(db, { hataOlunca: (h) => hatalar.push(h) });
    const rakip = new DatabaseSync(join(dizin, 'ofis.db'));
    rakip.exec('BEGIN IMMEDIATE');
    y.yaz(metin(1));
    y.yaz(metin(2));
    expect(() => y.flush()).toThrow(/locked|busy/i);
    expect(y.bekleyenSayisi).toBe(2);
    rakip.exec('ROLLBACK');
    rakip.close();
    vi.advanceTimersByTime(5000);
    expect(olaySayisi()).toBe(2);
    expect(y.bekleyenSayisi).toBe(0);
  });
});

describe('olay yazıcı — gizlilik (v4 §28.2 madde 5)', () => {
  it('kişisel sınıflı alan taşıyan olay yalnız tür + opak kimliğe indirgenir', () => {
    const y = new OlayYazici(db);
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    y.yaz(ofis('now.updated', { kimlik: 'opak-1', ilac: { sinif: 'saglik', deger: 'kanarya-ilac' }, saat: '08:00' }));
    y.yaz(ofis('now.updated', { kimlik: 'opak-2', tutar: { sinif: 'FINANS', deger: 'kanarya-tutar' } }));
    y.yaz(ofis('now.updated', { kimlik: 'opak-3', proje: { sinif: 'is', deger: 'gorunur' } }));
    y.flush();
    const db0 = yukler().join('\n');
    expect(db0).not.toContain('kanarya-ilac');
    expect(db0).not.toContain('kanarya-tutar');
    expect(db0).not.toContain('08:00');
    expect(db0).toContain('gorunur');
    expect(gelen[0]).toEqual({ id: 1, type: 'now.updated', ts: 1000, kimlik: 'opak-1', indirgendi: true });
    expect(gelen[1]).toEqual({ id: 2, type: 'now.updated', ts: 1000, kimlik: 'opak-2', indirgendi: true });
  });

  it('yük DB’ye yazılmadan önce redakte edilir', () => {
    const sir = 'kanarya-sir-91be44d0c7';
    sirKaydet(sir);
    const y = new OlayYazici(db);
    y.yaz(metin(1, `çıktı: ${sir}`));
    y.yaz(ofis('proje.ipucu', { kimlik: 'p', ayrinti: { token: 'herhangi-bir-deger' } }));
    y.flush();
    const db0 = yukler().join('\n');
    expect(db0).not.toContain(sir);
    expect(db0).not.toContain('herhangi-bir-deger');
  });
});

describe('olay yazıcı — 2. tur bulguları', () => {
  // Bulgu olayYazici.ts:258 — sınıf, şemanın düşürdüğü üst düzey alanda olsa da yakalanır.
  it('üst düzey sinif etiketli koşu olayı reddedilir; kanarya DB’ye ve aboneye gitmez', () => {
    const y = new OlayYazici(db);
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    const olay = { ...metin(1, 'kanarya-ilac-58'), sinif: 'saglik' } as unknown as Olay;
    expect(() => y.yaz(olay)).toThrow(OlayReddedildiHatasi);
    y.yaz(metin(2));
    y.flush();
    expect(yukler().join('\n')).not.toContain('kanarya-ilac-58');
    expect(gelen.map((o) => o.type)).toEqual(['text']);
  });

  // Bulgu olayYazici.ts:166 — dış transaction içindeki flush savepoint'i commit sanmaz.
  it('dış transaction içinde flush/onayYaz reddedilir; geri alınan dış işlem yayın bırakmaz', () => {
    const y = new OlayYazici(db);
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    y.yaz(metin(1));
    expect(() =>
      ham.tx(() => {
        y.flush();
      }),
    ).toThrow(DisIslemHatasi);
    expect(() => ham.tx(() => y.onayYaz(ofis('onay.bekliyor', { kimlik: 'ap1' })))).toThrow(DisIslemHatasi);
    expect(gelen).toEqual([]);
    expect(olaySayisi()).toBe(0);
    expect(y.bekleyenSayisi).toBe(1);
    y.flush();
    expect(gelen.map((o) => o.id)).toEqual([1]);
  });

  // Bulgu olayYazici.ts:181 — SQLITE_FULL olay başına ret değildir; parti bütünüyle geri çevrilir.
  it('disk dolu (SQLITE_FULL): hiçbir şey commit edilmez, kuyruk aynen kalır, onay satırı yazılmaz', () => {
    const y = new OlayYazici(db, { hataOlunca: () => undefined });
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    const sayfa = ham.get<{ page_count: number }>('PRAGMA page_count')?.page_count ?? 0;
    ham.exec(`PRAGMA max_page_count = ${sayfa}`);
    for (let i = 1; i <= 4; i++) y.yaz(metin(i, 'x'.repeat(20_000)));
    expect(() => y.flush()).toThrow(/full/i);
    expect(olaySayisi()).toBe(0);
    expect(y.bekleyenSayisi).toBe(4);
    const onayla = (): KayitliOlay =>
      y.onayYaz(ofis('onay.bekliyor', { kimlik: 'ap9' }), (d) => {
        d.run(
          "INSERT INTO approval(id, kind, summary, input_json, status, requested_at) VALUES ('ap9', 'dis_eylem', 'ö', '{}', 'bekliyor', 1)",
        );
      });
    expect(onayla).toThrow(/full/i);
    expect(ham.get<{ n: number }>('SELECT COUNT(*) AS n FROM approval')?.n).toBe(0);
    expect(gelen).toEqual([]);
    ham.exec('PRAGMA max_page_count = 1000000');
    expect(onayla().id).toBe(5);
    expect(olaySayisi()).toBe(5);
    expect(y.bekleyenSayisi).toBe(0);
    expect(ham.get<{ n: number }>('SELECT COUNT(*) AS n FROM approval')?.n).toBe(1);
  });

  // Bulgu olayYazici.ts:111 — geçmiş tek sorguda belleğe alınmaz; sayfalarla, boşluksuz ve tekrarsız.
  it('geçmiş sayfalarla oynatılır; yetişme sırasında yazılan canlı olay kaybolmaz ve tekrarlanmaz', () => {
    const y = new OlayYazici(db, { sayfaBoyu: 2 });
    for (let i = 1; i <= 5; i++) y.yaz(metin(i));
    y.flush();
    const gelen: number[] = [];
    y.abone(0, (o) => gelen.push(o.id));
    expect(gelen).toEqual([1, 2]);
    y.yaz(metin(6));
    y.flush();
    expect(gelen).toEqual([1, 2]);
    vi.runAllTimers();
    expect(gelen).toEqual([1, 2, 3, 4, 5, 6]);
    y.yaz(metin(7));
    y.flush();
    expect(gelen).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  // Bulgu olayYazici.ts:259 (redact sessionId) — oturum kimliği maskelenmeden saklanır ve yayınlanır.
  it('started olayının sessionId alanı redaksiyonda bozulmaz', () => {
    const y = new OlayYazici(db);
    const gelen: KayitliOlay[] = [];
    y.abone(0, (o) => gelen.push(o));
    y.yaz({ ...kosu, type: 'started', seq: 0, sessionId: 'sess-550e8400' });
    y.flush();
    expect(gelen[0]).toMatchObject({ type: 'started', sessionId: 'sess-550e8400' });
    expect(yukler()[0]).toContain('sess-550e8400');
  });
});

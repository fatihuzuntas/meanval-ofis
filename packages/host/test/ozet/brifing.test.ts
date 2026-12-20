// Günlük brifing: pencere, görev/bekleyen/kesilen koşu sayımı ve `ozet.brifing` RPC'si.
import { BrifingSonucuSemasi, type OfisYaml } from '@ofis/contracts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { brifingDerle, GIZLI_BRIFING } from '../../src/ozet/brifing.js';
import { brifingMetotlariKaydet } from '../../src/ozet/brifingRpc.js';

const SIMDI = Date.parse('2026-11-24T12:00:00+03:00');
const BASLANGIC = Date.parse('2026-11-23T00:00:00+03:00');
const ICERIDE = Date.parse('2026-11-23T10:00:00+03:00');

let db: Db;
beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => { db.kapat(); });

type Hassasiyet = 'is' | 'ozel' | 'finans';

function gorevEkle(id: string, zaman: number, durum = 'bitti', hassasiyet: Hassasiyet = 'is'): void {
  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, 'kullanici', 'p', 'c', ?, ?)`,
    id, zaman, durum, hassasiyet);
  db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, 0, 'e', 'lig', '', 'bitti')`,
    `${id}-s0`, id);
}

function kosuEkle(id: string, adim: string, durum: string, bas: number, bit: number | null): void {
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, ended_at)
    VALUES (?, ?, 1, 'claude', 'c1', '/yok', 'h', ?, ?, ?)`, id, adim, durum, bas, bit);
}

function onayEkle(id: string, gorev: string, durum = 'bekliyor'): void {
  db.run(`INSERT INTO approval(id, run_id, task_id, kind, summary, input_json, status, requested_at)
    VALUES (?, NULL, ?, 'plan', 's', '{}', ?, ?)`, id, gorev, durum, ICERIDE);
}

function tetikEkle(rutin: string, zaman: number, sonuc: 'calisti' | 'atlandi' | 'bekliyor', gorev: string | null = null): void {
  db.run(`INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES (?, ?, ?, ?)`, rutin, zaman, gorev, sonuc);
}

function ipucuEkle(proje: string, yanit: string | null): void {
  db.run(`INSERT INTO lifecycle_hint(project_id, rule, created_at, answer) VALUES (?, 'r', ?, ?)`, proje, ICERIDE, yanit);
}

describe('brifingDerle', () => {
  it('boş DB tüm sayılar 0; şema geçer', () => {
    expect(BrifingSonucuSemasi.parse(brifingDerle(db, SIMDI))).toEqual({
      gizli: false, baslangic: BASLANGIC, bitis: SIMDI, gorevler: { biten: 0, hata: 0 },
      bekleyen: { onay: 0, plan: 0, limit: 0, telafi: 0, ipucu: 0 }, kesilenKosu: 0,
    });
  });

  it('tohumlu DB her sayıyı birebir verir', () => {
    gorevEkle('b1', ICERIDE);
    gorevEkle('b2', ICERIDE + 1);
    gorevEkle('h1', ICERIDE, 'hata');
    gorevEkle('iptal', ICERIDE, 'iptal');
    gorevEkle('p1', ICERIDE, 'plan_bekliyor');
    gorevEkle('p2', ICERIDE, 'plan_bekliyor');
    gorevEkle('s', ICERIDE, 'suruyor');
    onayEkle('o1', 'p1');
    onayEkle('o2', 'p2');
    onayEkle('o3', 's', 'izin');
    kosuEkle('l1', 's-s0', 'limit_bekliyor', ICERIDE, null);
    kosuEkle('k1', 's-s0', 'interrupted', ICERIDE, ICERIDE + 10);
    kosuEkle('k2', 's-s0', 'interrupted', ICERIDE, null);
    kosuEkle('keski', 's-s0', 'interrupted', BASLANGIC - 5000, BASLANGIC - 1);
    tetikEkle('r', ICERIDE, 'bekliyor');
    tetikEkle('r', ICERIDE + 1, 'bekliyor', 's');
    tetikEkle('r', ICERIDE + 2, 'atlandi');
    ipucuEkle('a', null);
    ipucuEkle('b', null);
    ipucuEkle('c', 'kabul');
    expect(brifingDerle(db, SIMDI)).toMatchObject({
      gorevler: { biten: 2, hata: 1 },
      bekleyen: { onay: 2, plan: 2, limit: 1, telafi: 1, ipucu: 2 },
      kesilenKosu: 2,
    });
  });

  it('ozel ve finans görev, koşu ve onay sayılmaz', () => {
    for (const h of ['ozel', 'finans'] as const) {
      gorevEkle(`${h}-b`, ICERIDE, 'bitti', h);
      gorevEkle(`${h}-h`, ICERIDE, 'hata', h);
      gorevEkle(`${h}-p`, ICERIDE, 'plan_bekliyor', h);
      onayEkle(`${h}-o`, `${h}-p`);
      kosuEkle(`${h}-l`, `${h}-p-s0`, 'limit_bekliyor', ICERIDE, null);
      kosuEkle(`${h}-k`, `${h}-p-s0`, 'interrupted', ICERIDE, ICERIDE);
    }
    expect(brifingDerle(db, SIMDI)).toMatchObject({
      gorevler: { biten: 0, hata: 0 }, bekleyen: { onay: 0, plan: 0, limit: 0 }, kesilenKosu: 0,
    });
  });

  it('yapılandırma verilince silinen/kapalı rutinin telafisi ve silinen projenin ipucu sayılmaz', () => {
    tetikEkle('sabah', ICERIDE, 'bekliyor');
    tetikEkle('kapali', ICERIDE, 'bekliyor');
    tetikEkle('silinen', ICERIDE, 'bekliyor');
    ipucuEkle('var', null);
    ipucuEkle('silinen', null);
    const veri = {
      projeler: { var: { durum: 'aktif' } },
      rutinler: [
        { id: 'sabah', her: 'gun', saat: '09:00', calisan: 'yazar', etkin: true },
        { id: 'kapali', her: 'gun', saat: '09:00', calisan: 'yazar', etkin: false },
      ],
    } as unknown as OfisYaml;
    expect(brifingDerle(db, SIMDI, veri).bekleyen).toMatchObject({ telafi: 1, ipucu: 1 });
    expect(brifingDerle(db, SIMDI, null).bekleyen).toMatchObject({ telafi: 0, ipucu: 0 });
    expect(brifingDerle(db, SIMDI).bekleyen).toMatchObject({ telafi: 3, ipucu: 2 });
  });

  it('pencere sınırı: dünün gün başından bir ms önce sayılmaz, bir ms sonra sayılır', () => {
    gorevEkle('once', BASLANGIC - 1);
    gorevEkle('sinir', BASLANGIC);
    gorevEkle('sonra', BASLANGIC + 1);
    gorevEkle('acik', BASLANGIC, 'suruyor');
    kosuEkle('k-once', 'acik-s0', 'interrupted', BASLANGIC - 10, BASLANGIC - 1);
    kosuEkle('k-sonra', 'acik-s0', 'interrupted', BASLANGIC - 10, BASLANGIC + 1);
    const s = brifingDerle(db, SIMDI);
    expect(s.gorevler.biten).toBe(1);
    expect(s.kesilenKosu).toBe(1);
  });
});

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'brifing-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  brifingMetotlariKaydet(sunucu, { db, saat: () => SIMDI });
  const c = kayit.mock.calls.find(([ad]) => ad === 'ozet.brifing');
  const secenek: MetotSecenekleri | undefined = c?.[2];
  if (!c || !secenek?.sonuc) throw new Error('RPC kayıtlı değil');
  const sozlesme = secenek.sonuc;
  const cagir = async (params: unknown): Promise<unknown> => sozlesme.sema.parse(await c[1](params, baglam));
  return { cagir, secenek };
}

describe('ozet.brifing RPC', () => {
  it('ui rolü ve adIcermez: true ile kayıtlı; pencereyi saatten alır', async () => {
    gorevEkle('b', ICERIDE);
    const { cagir, secenek } = kur();
    expect(secenek.roller).toEqual(['ui']);
    expect(secenek.sonuc?.adIcermez).toBe(true);
    expect(await cagir({})).toMatchObject({ gizli: false, baslangic: BASLANGIC, bitis: SIMDI, gorevler: { biten: 1 } });
  });

  it('geçersiz parametre reddedilir', async () => {
    const { cagir } = kur();
    await expect(cagir({ fazla: 1 })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
  });

  it('kayıt modunda gizli ve sıfır döner', async () => {
    gorevEkle('b', ICERIDE);
    ipucuEkle('gizli-proje', null);
    const { cagir } = kur(new KayitModu({ baslangicAcik: true }));
    expect(await cagir(undefined)).toEqual(GIZLI_BRIFING);
  });
});

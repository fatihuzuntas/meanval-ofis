// Haftalık değerlendirme: pencere, görev/rutin/artefakt/maliyet sayımı, bayrak ve `ozet.haftalik` RPC'si.
import { HaftalikOzetSonucuSemasi } from '@ofis/contracts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { haftalikDerle } from '../../src/ozet/haftalik.js';
import { haftalikMetotlariKaydet } from '../../src/ozet/haftalikRpc.js';

const SIMDI = Date.parse('2026-11-24T12:00:00+03:00');
const BASLANGIC = Date.parse('2026-11-18T00:00:00+03:00');
const ICERIDE = Date.parse('2026-11-23T10:00:00+03:00');

let db: Db;
beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => { db.kapat(); });

type Hassasiyet = 'is' | 'ozel' | 'finans';

function gorevEkle(id: string, zaman: number, durum = 'bitti', hassasiyet: Hassasiyet = 'is', adim = 1, proje = 'lig'): void {
  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, 'kullanici', 'p', 'c', ?, ?)`,
    id, zaman, durum, hassasiyet);
  for (let i = 0; i < adim; i++) {
    db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, ?, 'e', ?, '', 'bitti')`,
      `${id}-s${i}`, id, i, proje);
  }
}

function kosuEkle(id: string, adim: string, bit: number, maliyet: number | null, tokIn: number | null = 0, tokOut: number | null = 0): void {
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, ended_at,
      tok_in, tok_out, cost_usd) VALUES (?, ?, 1, 'claude', 'c1', '/yok', 'h', 'bitti', ?, ?, ?, ?, ?)`,
  id, adim, bit - 1000, bit, tokIn, tokOut, maliyet);
}

function artefaktEkle(id: string, kosu: string, zaman: number): void {
  db.run(`INSERT INTO artifact(id, run_id, kind, local_path, mime, size, hash, provider, created_at)
    VALUES (?, ?, 'image', '/yok.png', 'image/png', 1, ?, 'claude', ?)`, id, kosu, id.padEnd(64, '0'), zaman);
}

function tetikEkle(rutin: string, zaman: number, sonuc: 'calisti' | 'atlandi' | 'bekliyor'): void {
  db.run(`INSERT INTO routine_fire(routine_id, scheduled_for, outcome) VALUES (?, ?, ?)`, rutin, zaman, sonuc);
}

describe('haftalikDerle', () => {
  it('boş DB sıfır ve boş dizi döner (koşusuz hafta maliyeti $0); şema geçer', () => {
    const s = haftalikDerle(db, SIMDI);
    expect(HaftalikOzetSonucuSemasi.parse(s)).toEqual({
      gizli: false, baslangic: BASLANGIC, bitis: SIMDI, gorevler: { biten: 0, hata: 0, iptal: 0 }, rutinler: [],
      artefakt: 0, maliyetUsd: 0, maliyetiBilinmeyenKosu: 0, token: { giris: 0, cikis: 0 }, tokeniBilinmeyenKosu: 0, bayraklar: [],
      projeler: [],
    });
  });

  it('pencere sınırı: gün başından bir ms önce sayılmaz, bir ms sonra sayılır', () => {
    gorevEkle('once', BASLANGIC - 1);
    gorevEkle('sinir', BASLANGIC);
    gorevEkle('sonra', BASLANGIC + 1);
    tetikEkle('r', BASLANGIC - 1, 'calisti');
    tetikEkle('r', BASLANGIC + 1, 'calisti');
    const s = haftalikDerle(db, SIMDI);
    expect(s.gorevler.biten).toBe(1);
    expect(s.rutinler).toEqual([{ rutinId: 'r', calisti: 1, atlandi: 0, bekliyor: 0 }]);
  });

  it('iki adımlı görev tek sayılır; durumlar ayrı sayılır; açık görev sayılmaz', () => {
    gorevEkle('iki', BASLANGIC - 5000, 'bitti', 'is', 2);
    kosuEkle('k0', 'iki-s0', ICERIDE, 1, 10, 20);
    kosuEkle('k1', 'iki-s1', ICERIDE + 1, 2, 5, 5);
    gorevEkle('h', ICERIDE, 'hata');
    gorevEkle('i', ICERIDE, 'iptal');
    gorevEkle('acik', ICERIDE, 'suruyor');
    const s = haftalikDerle(db, SIMDI);
    expect(s.gorevler).toEqual({ biten: 1, hata: 1, iptal: 1 });
    expect(s.maliyetUsd).toBe(3);
    expect(s.token).toEqual({ giris: 15, cikis: 25 });
  });

  it('ozel ve finans görev, koşu ve artefakt hiçbir sayıya girmez', () => {
    for (const h of ['ozel', 'finans'] as const) {
      gorevEkle(h, ICERIDE, 'bitti', h);
      kosuEkle(`${h}-k`, `${h}-s0`, ICERIDE, 9, 100, 100);
      artefaktEkle(`${h}-a`, `${h}-k`, ICERIDE);
    }
    gorevEkle('is', ICERIDE);
    kosuEkle('is-k', 'is-s0', ICERIDE, null);
    artefaktEkle('is-a', 'is-k', ICERIDE);
    artefaktEkle('eski-a', 'is-k', BASLANGIC);
    const s = haftalikDerle(db, SIMDI);
    expect(s.gorevler.biten).toBe(1);
    expect(s.artefakt).toBe(1);
    expect(s.maliyetUsd).toBeNull();
    expect(s.maliyetiBilinmeyenKosu).toBe(1);
    expect(s.token).toEqual({ giris: 0, cikis: 0 });
  });

  it('maliyeti NULL koşu bilinmeyeni artırır, toplamı bozmaz', () => {
    gorevEkle('g', ICERIDE);
    kosuEkle('a', 'g-s0', ICERIDE, 0.25);
    kosuEkle('b', 'g-s0', ICERIDE + 1, null);
    const s = haftalikDerle(db, SIMDI);
    expect(s.maliyetUsd).toBeCloseTo(0.25);
    expect(s.maliyetiBilinmeyenKosu).toBe(1);
  });

  it('token kullanımı ölçülemeyen koşu sıfır sayılmaz: tek koşuda null, karışıkta ayrı sayılır', () => {
    gorevEkle('g', ICERIDE);
    kosuEkle('a', 'g-s0', ICERIDE, null, null, null);
    const tek = haftalikDerle(db, SIMDI);
    expect(HaftalikOzetSonucuSemasi.parse(tek).token).toBeNull();
    expect(tek.tokeniBilinmeyenKosu).toBe(1);
    kosuEkle('b', 'g-s0', ICERIDE + 1, null, 7, 9);
    const karisik = haftalikDerle(db, SIMDI);
    expect(karisik.token).toEqual({ giris: 7, cikis: 9 });
    expect(karisik.tokeniBilinmeyenKosu).toBe(1);
  });

  it('sondan iki atlandi bayrak üretir; atlandi, calisti, atlandi üretmez', () => {
    tetikEkle('kotu', ICERIDE - 3000, 'calisti');
    tetikEkle('kotu', ICERIDE - 2000, 'atlandi');
    tetikEkle('kotu', ICERIDE - 1000, 'atlandi');
    tetikEkle('karisik', ICERIDE - 3000, 'atlandi');
    tetikEkle('karisik', ICERIDE - 2000, 'calisti');
    tetikEkle('karisik', ICERIDE - 1000, 'atlandi');
    tetikEkle('karisik', BASLANGIC, 'atlandi');
    const s = haftalikDerle(db, SIMDI);
    expect(s.bayraklar).toEqual([{ tur: 'rutin_atlaniyor', rutinId: 'kotu', adet: 2 }]);
    expect(s.rutinler).toEqual([
      { rutinId: 'karisik', calisti: 1, atlandi: 2, bekliyor: 0 },
      { rutinId: 'kotu', calisti: 1, atlandi: 2, bekliyor: 0 },
    ]);
  });

  it('telafi "sor" akışı: en yeni tetik bekliyor iken önceki ardışık atlamalar bayrak üretir', () => {
    for (let i = 4; i >= 1; i--) tetikEkle('gunluk', ICERIDE - i * 86_400_000, 'atlandi');
    tetikEkle('gunluk', ICERIDE, 'bekliyor');
    const s = haftalikDerle(db, SIMDI);
    expect(s.bayraklar).toEqual([{ tur: 'rutin_atlaniyor', rutinId: 'gunluk', adet: 4 }]);
  });

  it('101 rutinde yalnız sonuncusu bayrak: rutin dökümü 100 ile sınırlı kalır, bayrak tek sorguda bulunur', () => {
    const ad = (i: number): string => `r${String(i).padStart(3, '0')}`;
    for (let i = 0; i < 100; i++) tetikEkle(ad(i), ICERIDE, 'calisti');
    tetikEkle(ad(100), ICERIDE - 2000, 'atlandi');
    tetikEkle(ad(100), ICERIDE - 1000, 'atlandi');
    const casus = vi.spyOn(db, 'all');
    const s = haftalikDerle(db, SIMDI);
    const tetikSorgusu = casus.mock.calls.filter(([sql]) => String(sql).includes('routine_fire')).length;
    casus.mockRestore();
    expect(s.rutinler).toHaveLength(100);
    expect(s.rutinler.at(-1)?.rutinId).toBe(ad(99));
    expect(s.bayraklar).toEqual([{ tur: 'rutin_atlaniyor', rutinId: ad(100), adet: 2 }]);
    expect(tetikSorgusu).toBe(2);
  });

  it('son bekliyor seriyi korur; araya giren bekliyor ve calisti seriyi keser', () => {
    tetikEkle('korunan', ICERIDE - 3000, 'atlandi');
    tetikEkle('korunan', ICERIDE - 2000, 'atlandi');
    tetikEkle('korunan', ICERIDE - 1000, 'bekliyor');
    tetikEkle('korunan', ICERIDE, 'bekliyor');
    tetikEkle('kesik', ICERIDE - 4000, 'atlandi');
    tetikEkle('kesik', ICERIDE - 3000, 'atlandi');
    tetikEkle('kesik', ICERIDE - 2000, 'calisti');
    tetikEkle('kesik', ICERIDE - 1000, 'atlandi');
    tetikEkle('kesik', ICERIDE, 'bekliyor');
    tetikEkle('ara', ICERIDE - 3000, 'atlandi');
    tetikEkle('ara', ICERIDE - 2000, 'bekliyor');
    tetikEkle('ara', ICERIDE - 1000, 'atlandi');
    tetikEkle('hepsi-bekliyor', ICERIDE - 1000, 'bekliyor');
    tetikEkle('hepsi-bekliyor', ICERIDE, 'bekliyor');
    expect(haftalikDerle(db, SIMDI).bayraklar).toEqual([{ tur: 'rutin_atlaniyor', rutinId: 'korunan', adet: 2 }]);
  });

  it('100den fazla rutin bayrak hak ederse sonuç kimlik sırasıyla 100de kalır', () => {
    const ad = (i: number): string => `b${String(i).padStart(3, '0')}`;
    for (let i = 104; i >= 0; i--) {
      tetikEkle(ad(i), ICERIDE - 2000, 'atlandi');
      tetikEkle(ad(i), ICERIDE - 1000, 'atlandi');
    }
    const s = HaftalikOzetSonucuSemasi.parse(haftalikDerle(db, SIMDI));
    expect(s.bayraklar).toHaveLength(100);
    expect(s.bayraklar[0]?.rutinId).toBe(ad(0));
    expect(s.bayraklar.at(-1)?.rutinId).toBe(ad(99));
  });

  it('proje dökümü: süreye göre azalan, eşitlikte kimliğe göre; eşzamanlı koşular ayrı sayılır', () => {
    const kosu = (id: string, adim: string, bas: number | null, bit: number | null,
      maliyet: number | null = null, tokIn: number | null = null, tokOut: number | null = null): void => {
      db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, ended_at,
        cost_usd, tok_in, tok_out) VALUES (?, ?, 1, 'claude', 'c1', '/yok', 'h', 'bitti', ?, ?, ?, ?, ?)`,
      id, adim, bas, bit, maliyet, tokIn, tokOut);
    };
    gorevEkle('a', ICERIDE, 'bitti', 'is', 1, 'alfa');
    gorevEkle('b', ICERIDE, 'bitti', 'is', 1, 'beta');
    gorevEkle('c', ICERIDE, 'bitti', 'is', 1, 'ceta');
    kosu('a1', 'a-s0', ICERIDE, ICERIDE + 5000, 0.5, 10, 20);
    kosu('a2', 'a-s0', ICERIDE, ICERIDE + 5000, 0.25, 5, 5); // eşzamanlı: 10 sn toplam
    kosu('b1', 'b-s0', ICERIDE, ICERIDE + 10_000, 0, 0, 0); // ölçülmüş sıfır
    kosu('c1', 'c-s0', ICERIDE, ICERIDE + 3000, 1, 7, 8);
    kosu('c2', 'c-s0', null, ICERIDE + 9000); // eksik başlangıç: sayılmaz
    kosu('c3', 'c-s0', ICERIDE, null); // eksik bitiş: sayılmaz
    kosu('c4', 'c-s0', ICERIDE + 9000, ICERIDE); // ters aralık: sayılmaz
    kosu('c5', 'c-s0', BASLANGIC - 5000, BASLANGIC, 50, 50, 50); // bitiş pencere dışında (sınır hariç)
    kosu('c6', 'c-s0', SIMDI - 2000, SIMDI); // bitiş sınırı dahil: 2 sn, ölçümsüz
    gorevEkle('o', ICERIDE, 'bitti', 'ozel', 1, 'gizli1');
    gorevEkle('f', ICERIDE, 'bitti', 'finans', 1, 'gizli2');
    kosu('o1', 'o-s0', ICERIDE, ICERIDE + 99_000);
    kosu('f1', 'f-s0', ICERIDE, ICERIDE + 99_000);
    gorevEkle('p', ICERIDE, 'bitti', 'is', 1, '');
    kosu('p1', 'p-s0', ICERIDE, ICERIDE + 99_000); // boş proje kimliği: sayılmaz
    const s = HaftalikOzetSonucuSemasi.parse(haftalikDerle(db, SIMDI));
    expect(s.projeler).toEqual([
      { projeId: 'alfa', kosu: 2, sureMs: 10_000, maliyetUsd: 0.75, maliyetiBilinmeyenKosu: 0,
        token: { giris: 15, cikis: 25 }, tokeniBilinmeyenKosu: 0 },
      { projeId: 'beta', kosu: 1, sureMs: 10_000, maliyetUsd: 0, maliyetiBilinmeyenKosu: 0,
        token: { giris: 0, cikis: 0 }, tokeniBilinmeyenKosu: 0 },
      { projeId: 'ceta', kosu: 2, sureMs: 5000, maliyetUsd: 1, maliyetiBilinmeyenKosu: 1,
        token: { giris: 7, cikis: 8 }, tokeniBilinmeyenKosu: 1 },
    ]);
  });

  it('proje dökümü: hiç ölçüm yoksa maliyet ve token null', () => {
    gorevEkle('g', ICERIDE, 'bitti', 'is', 1, 'sessiz');
    kosuEkle('k', 'g-s0', ICERIDE, null, null, null);
    expect(HaftalikOzetSonucuSemasi.parse(haftalikDerle(db, SIMDI)).projeler).toEqual([
      { projeId: 'sessiz', kosu: 1, sureMs: 1000, maliyetUsd: null, maliyetiBilinmeyenKosu: 1, token: null, tokeniBilinmeyenKosu: 1 },
    ]);
  });

  it('proje dökümü en fazla 10 proje verir', () => {
    for (let i = 0; i < 12; i++) {
      const id = `g${i}`;
      gorevEkle(id, ICERIDE, 'bitti', 'is', 1, `p${String(i).padStart(2, '0')}`);
      kosuEkle(`k${i}`, `${id}-s0`, ICERIDE + i, null);
    }
    const s = haftalikDerle(db, SIMDI);
    expect(s.projeler).toHaveLength(10);
    expect(s.projeler?.[0]?.projeId).toBe('p00');
  });

  it('koşusuz görev kapanış olayının anına göre sayılır (eski plan bu hafta reddedildi)', () => {
    const olay = (tur: string, gorevId: string, ts: number): void => {
      db.run(`INSERT INTO event(run_id, seq, ts, type, payload) VALUES (NULL, NULL, ?, ?, ?)`, ts, tur, JSON.stringify({ type: tur, ts, gorevId }));
    };
    gorevEkle('plan', BASLANGIC - 20 * 86_400_000, 'iptal', 'is', 0);
    olay('gorev.iptal', 'plan', ICERIDE);
    gorevEkle('eski', BASLANGIC - 20 * 86_400_000, 'hata', 'is', 0);
    olay('gorev.hata', 'eski', BASLANGIC - 1);
    const s = haftalikDerle(db, SIMDI);
    expect(s.gorevler).toEqual({ biten: 0, hata: 0, iptal: 1 });
  });
});

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'haftalik-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  haftalikMetotlariKaydet(sunucu, { db, saat: () => SIMDI });
  const c = kayit.mock.calls.find(([ad]) => ad === 'ozet.haftalik');
  const secenek: MetotSecenekleri | undefined = c?.[2];
  if (!c || !secenek?.sonuc) throw new Error('RPC kayıtlı değil');
  const sozlesme = secenek.sonuc;
  const cagir = async (params: unknown): Promise<unknown> => sozlesme.sema.parse(await c[1](params, baglam));
  return { cagir, secenek };
}

describe('ozet.haftalik RPC', () => {
  it('ui rolü ve adIcermez: false ile kayıtlı; pencereyi saatten alır', async () => {
    tetikEkle('r', ICERIDE, 'bekliyor');
    const { cagir, secenek } = kur();
    expect(secenek.roller).toEqual(['ui']);
    expect(secenek.sonuc?.adIcermez).toBe(false);
    expect(await cagir({})).toMatchObject({ gizli: false, bitis: SIMDI, rutinler: [{ rutinId: 'r', bekliyor: 1 }] });
  });

  it('geçersiz parametre reddedilir', async () => {
    const { cagir } = kur();
    await expect(cagir({ fazla: 1 })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
  });

  it('kayıt modunda gizli ve boş döner', async () => {
    tetikEkle('gizli-rutin', ICERIDE, 'atlandi');
    const { cagir } = kur(new KayitModu({ baslangicAcik: true }));
    expect(await cagir(undefined)).toMatchObject({ gizli: true, rutinler: [], bayraklar: [] });
    expect(await cagir(undefined)).not.toHaveProperty('projeler');
  });
});

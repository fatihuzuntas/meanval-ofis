// Yoklama + koşu gözlemi birleşimi (tur4 bulgu 2): gözlem yalnız yükseltir, yoklamayı gizlemez; ekran ve
// kapı aynı değeri görür; CLI sürümü değişince yoklama da gözlem de bayatlar.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KayitliOlay, YetenekHucresi, YetenekSaglayici } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import type { SabitProfil } from '../../src/orkestrasyon/profil.js';
import { yetenekKapisiKur } from '../../src/orkestrasyon/yetenekKapisi.js';
import { YetenekDeposu } from '../../src/yetenek/depo.js';
import { YetenekServisi, type YetenekServisSecenekleri } from '../../src/yetenek/servis.js';
import { runtimeSurumleri, surumKaynagiKur } from '../../src/yetenek/surumKaynagi.js';
import { sahteEnvanter, testDb } from './yardimci.js';

let db: Db;
let zaman = 100_000_000;
let sira = 0;
beforeEach(() => {
  db = testDb();
  zaman = 100_000_000;
});
afterEach(() => db.kapat());

function arac(provider: YetenekSaglayici, ad: string): KayitliOlay {
  sira += 1;
  return {
    id: sira, ts: zaman, type: 'tool_use', phase: 'end', kind: 'web_search', ad, ozet: ad, ok: true,
    provider, accountId: 'h', runId: 'r1', seq: sira,
  };
}

function profil(saglayici: 'codex' | 'agy' | 'claude'): SabitProfil {
  return {
    surum: 1, calisanId: 'c', projeId: null, kurumId: null, saglayici, hesapId: `${saglayici}-ana`, hesapDizini: null,
    model: 'm', erisim: 'tam', kalkan: false, cwd: '/tmp', ekDizinler: [], tavan: { maxTurns: 5, zamanAsimiDk: 10 },
    configOzeti: null,
    yetenekProfili: {
      tasiyici: { kosuIciOnay: false, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false },
      yetenek: null,
    },
  };
}

function kur(ek: Partial<YetenekServisSecenekleri> = {}) {
  const s = new YetenekServisi({ db, envanter: sahteEnvanter([]).fn, saat: () => zaman, ...ek });
  const kapi = yetenekKapisiKur(s, db, () => zaman);
  const hucre = async (id: string, sg: YetenekSaglayici): Promise<YetenekHucresi | undefined> =>
    (await s.liste()).satirlar.find((x) => x.id === id)?.hucreler.find((h) => h.saglayici === sg);
  return { s, kapi, hucre };
}

describe('gözlem yoklamayı gölgelemez', () => {
  it('yoklama hazırken gelen koşu gözlemi: hücre "denendi" çalışır, kapı yoklama kaydıyla izin verir', async () => {
    const { s, kapi, hucre } = kur({ ozellikYoklayici: async (sg) => (sg === 'agy' ? { surum: '1.0.0', ozellikler: ['search_web'] } : null) });
    await s.yokla();
    const yoklamaId = s.depo.sonKanit('web_arama', 'agy', 'varsayilan').yoklama?.id;
    expect(s.gozlemci.isle(arac('agy', 'search_web'))).not.toBeNull();
    expect(await hucre('web_arama', 'agy')).toMatchObject({ durum: 'hazir', kanit: 'denendi', kaynak: 'kosu' });
    expect(await kapi('web_arama', profil('agy'))).toMatchObject({ izin: true, probeId: yoklamaId });
  });

  it('yalnız gözlem: hücre çalışır ve kapı gözlem kaydıyla izin verir (ekran ile kapı çelişmez)', async () => {
    const { s, kapi, hucre } = kur();
    const g = s.gozlemci.isle(arac('agy', 'search_web'));
    expect(await hucre('web_arama', 'agy')).toMatchObject({ durum: 'hazir', kaynak: 'kosu' });
    expect(await kapi('web_arama', profil('agy'))).toMatchObject({ izin: true, probeId: g?.id });
  });

  it('yoklamanın "bağlantı gerekli" sonucu gözlemle gizlenmez; kapı da reddeder', async () => {
    const { s, kapi, hucre } = kur({
      ozellikYoklayici: async (sg) => (sg === 'codex' ? { surum: '1.0.0', ozellikler: [], denetlenen: ['web_search'] } : null),
    });
    await s.yokla();
    s.gozlemci.isle(arac('codex', 'web_search'));
    expect((await hucre('web_arama', 'codex'))?.durum).toBe('baglanti_gerekli');
    expect(await kapi('web_arama', profil('codex'))).toMatchObject({ izin: false, durum: 'baglanti_gerekli' });
  });

  it('belirsiz (belge) yoklamayı gözlem yükseltir', async () => {
    const { s, kapi, hucre } = kur({
      ozellikYoklayici: async (sg) => (sg === 'agy'
        ? { surum: '1.0.0', ozellikler: [], denetlenen: ['search_web'], ayrinti: { search_web: { kaynak: 'belge', durum: 'unknown' } } }
        : null),
    });
    await s.yokla();
    expect(await hucre('web_arama', 'agy')).toMatchObject({ durum: 'bilinmiyor', kaynak: 'belge' });
    expect((await kapi('web_arama', profil('agy'))).izin).toBe(false);
    s.gozlemci.isle(arac('agy', 'search_web'));
    expect(await hucre('web_arama', 'agy')).toMatchObject({ durum: 'hazir', kaynak: 'kosu' });
    expect((await kapi('web_arama', profil('agy'))).izin).toBe(true);
  });
});

describe('sürüm bayatlaması', () => {
  it('CLI sürümü değişince koşu gözlemi de bayatlar; hücre ve kapı birlikte kapanır', async () => {
    let surum = '1.0.0';
    const { s, kapi, hucre } = kur({ surumler: () => ({ agy: surum }) });
    expect(s.gozlemci.isle(arac('agy', 'search_web'))).toMatchObject({ providerVersion: '1.0.0' });
    expect((await hucre('web_arama', 'agy'))?.durum).toBe('hazir');
    surum = '1.1.0';
    const h = await hucre('web_arama', 'agy');
    expect(h?.durum).toBe('bilinmiyor');
    expect(h?.gerekce).toMatch(/sürüm değişti/);
    expect((await kapi('web_arama', profil('agy'))).izin).toBe(false);
    // Yeni sürümde aynı gün yeni gözlem yazılır.
    expect(s.gozlemci.isle(arac('agy', 'search_web'))).toMatchObject({ providerVersion: '1.1.0' });
    expect((await hucre('web_arama', 'agy'))?.durum).toBe('hazir');
  });

  it('ek biçim farkı (1.2.3 ile 1.2.3-beta) bayatlatmaz', async () => {
    let surum = '1.2.3';
    const { s, hucre } = kur({ surumler: () => ({ agy: surum }) });
    s.gozlemci.isle(arac('agy', 'search_web'));
    surum = '1.2.3-beta.1';
    expect((await hucre('web_arama', 'agy'))?.durum).toBe('hazir');
  });

  it('sürüm kaynağı: runtime.json ile son --version yoklamasından yenisi', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'surum-'));
    try {
      const yol = join(dizin, 'runtime.json');
      await writeFile(yol, JSON.stringify({ binler: {}, surumler: { node: '24.0.0', agy: '2.0.0', codex: 5 } }));
      expect(runtimeSurumleri('bozuk')).toEqual({});
      const depo = new YetenekDeposu(db);
      const kaynak = surumKaynagiKur(depo, yol);
      expect(kaynak()).toEqual({ agy: '2.0.0' });
      // Dosyadan daha yeni yoklama kaydı kazanır; yalnız `oz:` kayıtları sayılır.
      depo.ekle({
        capabilityId: 'web_arama', provider: 'agy', accountRef: 'varsayilan', model: null, transport: 'cli',
        providerVersion: '2.1.0', profileHash: 'oz:x', status: 'available', evidenceLevel: 'yardim_dokuman',
        evidenceRef: null, observedAt: Date.now() + 60_000, result: {},
      });
      expect(kaynak()).toEqual({ agy: '2.1.0' });
      expect(surumKaynagiKur(depo)()).toEqual({ agy: '2.1.0' });
      expect(surumKaynagiKur(depo, join(dizin, 'yok.json'))()).toEqual({ agy: '2.1.0' });
    } finally {
      await rm(dizin, { recursive: true, force: true });
    }
  });
});

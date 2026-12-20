// Koşu gözlemi (`denendi` kanıtı), kanıt koruma, kaynak alanı ve ekran açılışı otomatik yoklaması.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YetenekListeSonucuSemasi, type KayitliOlay } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { OlayYazici, type Abone } from '../../src/olayYazici.js';
import { aractanYetenek, KosuGozlemcisi, YetenekServisi } from '../../src/yetenek/index.js';
import { YetenekDeposu } from '../../src/yetenek/depo.js';
import { sahteEnvanter, sahteKayit, testDb } from './yardimci.js';

const GUN = 24 * 60 * 60 * 1000;
let db: Db;
let zaman = 10 * GUN;
let sira = 0;
beforeEach(() => {
  db = testDb();
  zaman = 10 * GUN;
});
afterEach(() => db.kapat());

function arac(provider: 'claude' | 'codex' | 'agy' | 'demo', ad: string, ok = true, phase: 'start' | 'end' = 'end'): KayitliOlay {
  sira += 1;
  return {
    id: sira, ts: zaman, type: 'tool_use', phase, kind: 'web_search', ad, ozet: ad, ok,
    provider, accountId: 'h', runId: 'r1', seq: sira,
  };
}

const kayitSayisi = (): number => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM capability_probe')?.n ?? 0;

describe('araç adı eşlemesi', () => {
  it('sağlayıcıya özgü yerleşik araçlar ve MCP araçları', () => {
    expect(aractanYetenek('agy', 'generate_image')).toBe('resim_uret');
    expect(aractanYetenek('agy', 'search_web')).toBe('web_arama');
    expect(aractanYetenek('agy', 'read_url_content')).toBe('url_oku');
    expect(aractanYetenek('agy', 'browser_click')).toBe('tarayici');
    expect(aractanYetenek('claude', 'WebSearch')).toBe('web_arama');
    expect(aractanYetenek('claude', 'WebFetch')).toBe('url_oku');
    expect(aractanYetenek('codex', 'web_search')).toBe('web_arama');
    expect(aractanYetenek('claude', 'mcp__figma__get_design_context')).toBe('figma');
    expect(aractanYetenek('agy', 'mcp__coolify-ark__deploy')).toBe('coolify');
    // Katalogda bu sağlayıcıya bağlı değil ya da bilinmeyen araç → kanıt yok.
    expect(aractanYetenek('agy', 'mcp__figma__x')).toBeNull();
    expect(aractanYetenek('claude', 'Bash')).toBeNull();
    expect(aractanYetenek('claude', 'generate_image')).toBeNull();
  });
});

describe('KosuGozlemcisi', () => {
  it('başarılı araç günde bir kez denendi yazar; hata, başlangıç ve demo yok sayılır', () => {
    const g = new KosuGozlemcisi({ depo: new YetenekDeposu(db), saat: () => zaman });
    expect(g.isle(arac('agy', 'search_web', false))).toBeNull();
    expect(g.isle(arac('agy', 'search_web', true, 'start'))).toBeNull();
    expect(g.isle(arac('demo', 'search_web'))).toBeNull();
    expect(g.isle(arac('agy', 'search_web'))).toMatchObject({
      capabilityId: 'web_arama', provider: 'agy', status: 'available', evidenceLevel: 'denendi', result: { kaynak: 'kosu' },
    });
    expect(g.isle(arac('agy', 'search_web'))).toBeNull();
    // Yeni gözlemci (host yeniden başladı) aynı gün DB'deki kayda bakar.
    const g2 = new KosuGozlemcisi({ depo: new YetenekDeposu(db), saat: () => zaman });
    expect(g2.isle(arac('agy', 'search_web'))).toBeNull();
    zaman += GUN;
    expect(g2.isle(arac('agy', 'search_web'))).not.toBeNull();
    expect(kayitSayisi()).toBe(2);
  });

  it('servis olaylara abone olur; liste hazır, kaynak "kosu", son yoklama koşuyu saymaz', async () => {
    let dinleyici: Abone | null = null;
    const olaylar = { dinle: (fn: Abone) => { dinleyici = fn; return () => undefined; } };
    const s = new YetenekServisi({ db, envanter: sahteEnvanter([]).fn, saat: () => zaman, olaylar });
    expect(dinleyici).not.toBeNull();
    dinleyici!(arac('claude', 'WebSearch'));
    const r = YetenekListeSonucuSemasi.parse(await s.liste());
    const hucre = r.satirlar.find((x) => x.id === 'web_arama')?.hucreler.find((h) => h.saglayici === 'claude');
    expect(hucre).toMatchObject({ durum: 'hazir', kanit: 'denendi', kaynak: 'kosu' });
    expect(hucre?.gerekce).toMatch(/koşusunda/);
    expect(r.sonYoklama).toBeNull();
    expect(r.yoklamaGerekli).toBe(true);
  });

  it('sonraki CLI yoklaması koşu kanıtını düşürmez (ayrı kayıtlar, okurken birleşir)', async () => {
    const s = new YetenekServisi({
      db, envanter: sahteEnvanter([]).fn, saat: () => zaman,
      ozellikYoklayici: async (sg) => (sg === 'agy' ? { surum: '1', ozellikler: ['search_web'] } : null),
    });
    s.gozlemci.isle(arac('agy', 'search_web'));
    await s.yokla();
    expect(s.depo.sonKanit('web_arama', 'agy', 'varsayilan')).toMatchObject({
      yoklama: { evidenceLevel: 'yardim_dokuman', result: { kaynak: 'cli' } },
      gozlem: { evidenceLevel: 'denendi', result: { kaynak: 'kosu' } },
    });
    zaman += 3 * GUN; // denendi zamanla bayatlamaz
    const hucre = (await s.liste()).satirlar.find((x) => x.id === 'web_arama')?.hucreler.find((h) => h.saglayici === 'agy');
    expect(hucre).toMatchObject({ durum: 'hazir', kaynak: 'kosu' });
  });
});

describe('ekran açılışı: tazele', () => {
  it('yoklama yok ya da 24 saatten eskiyse sıfır token yoklama; arada yoklamaz; tazele yoksa hiç yoklamaz', async () => {
    const env = sahteEnvanter([sahteKayit('claude', 'figma')]);
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman });
    expect((await s.liste()).otomatikYoklandi).toBe(false);
    expect(env.cagrilar).toEqual([false]);
    const ilk = await s.liste({ tazele: true });
    expect(ilk).toMatchObject({ otomatikYoklandi: true, yoklamaGerekli: false, sonYoklama: zaman });
    expect(ilk.mcp.find((x) => x.id === 'figma')?.hucreler.find((h) => h.saglayici === 'claude')?.kaynak).toBe('cli');
    zaman += 23 * 60 * 60 * 1000;
    expect((await s.liste({ tazele: true })).otomatikYoklandi).toBe(false);
    zaman += 2 * 60 * 60 * 1000;
    expect((await s.liste({ tazele: true })).otomatikYoklandi).toBe(true);
    expect(env.cagrilar.filter((c) => c)).toHaveLength(2);
  });

  it('eşzamanlı iki ekran isteği tek yoklama paylaşır; yoklama hatası listeyi düşürmez', async () => {
    const env = sahteEnvanter([]);
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman });
    await Promise.all([s.liste({ tazele: true }), s.liste({ tazele: true })]);
    expect(env.cagrilar.filter((c) => c)).toHaveLength(1);
    const kotu = new YetenekServisi({
      db: testDb(), saat: () => zaman, envanter: async (i) => ({ zaman: 1, kayitlar: [], saglayiciCliBaslatildi: i.yokla ? 1 : 0 }),
    });
    expect(await kotu.liste({ tazele: true })).toMatchObject({ otomatikYoklandi: false, yoklamaGerekli: true });
  });
});

describe('OlayYazici iç dinleyici', () => {
  it('commit sonrası canlı olayı iletir; IPC abonesi sayılmaz; kapanışta bırakılır', () => {
    const y = new OlayYazici(db);
    const gelen: string[] = [];
    const g = new KosuGozlemcisi({ depo: new YetenekDeposu(db), saat: () => zaman });
    const cik = g.baslat({ dinle: (fn) => y.dinle((o) => { gelen.push(o.type); fn(o); }) });
    expect(y.aboneSayisi).toBe(0);
    const olay = { ...arac('agy', 'search_web'), id: undefined };
    y.yaz(olay);
    y.flush();
    expect(gelen).toEqual(['tool_use']);
    expect(kayitSayisi()).toBe(1);
    cik();
    y.yaz(olay);
    y.flush();
    expect(gelen).toHaveLength(1);
    y.kapat();
  });
});

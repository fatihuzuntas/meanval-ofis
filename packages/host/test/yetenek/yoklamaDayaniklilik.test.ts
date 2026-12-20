// Tur 5: liste bekleme sınırı, zaman aşımı kaydının gölgelememesi, arkada kalan adımlar, bayatlık nedeni
// (zaman / MCP profili) ve üretimde runtime.json sürüm kaynağı.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KayitliOlay, YetenekSaglayici } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { yetenekKur } from '../../src/baslat/m3.js';
import { OlayYazici } from '../../src/olayYazici.js';
import type { MCPEnvanterIstegi, MCPEnvanterSonucu, MCPKaydi } from '../../src/ortamlar/mcp-envanter/index.js';
import { YetenekServisi } from '../../src/yetenek/servis.js';
import { sahteKayit, testDb } from './yardimci.js';

const SAAT = 60 * 60 * 1000;
const GUN = 24 * SAAT;
let db: Db;
let zaman = 10 * GUN;
let sira = 0;
beforeEach(() => {
  db = testDb();
  zaman = 10 * GUN;
});
afterEach(() => db.kapat());

const bekle = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Yoklama gecikmesi ve kayıtları değiştirilebilen, eşzamanlı yoklamayı sayan envanter. */
function envanter(kayitlar: MCPKaydi[]) {
  const d = { gecikme: 0, kayitlar, suren: 0, enCok: 0, yoklama: 0 };
  const fn = async (i: MCPEnvanterIstegi): Promise<MCPEnvanterSonucu> => {
    if (i.yokla) {
      d.yoklama += 1;
      d.suren += 1;
      d.enCok = Math.max(d.enCok, d.suren);
      await bekle(d.gecikme);
      d.suren -= 1;
    }
    return { zaman: 1, kayitlar: d.kayitlar.filter((k) => i.kaynaklar.includes(k.saglayici)), saglayiciCliBaslatildi: 0 };
  };
  return { fn, d };
}

function arac(provider: YetenekSaglayici, ad: string): KayitliOlay {
  sira += 1;
  return {
    id: sira, ts: zaman, type: 'tool_use', phase: 'end', kind: 'web_search', ad, ozet: ad, ok: true,
    provider, accountId: 'h', runId: 'r1', seq: sira,
  };
}

async function mcpHucre(s: YetenekServisi, id: string, sg: YetenekSaglayici) {
  return (await s.liste()).mcp.find((x) => x.id === id)?.hucreler.find((h) => h.saglayici === sg);
}

describe('liste({tazele}) bekleme sınırı', () => {
  it('yoklama sınırı aşarsa liste eldeki kayıtla döner; yoklama arkada biter', async () => {
    const env = envanter([sahteKayit('claude', 'figma')]);
    env.d.gecikme = 150;
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman, listeBeklemeMs: 20 });
    const once = Date.now();
    const r = await s.liste({ tazele: true });
    expect(Date.now() - once).toBeLessThan(120);
    expect(r).toMatchObject({ otomatikYoklandi: false, sonYoklama: null });
    await bekle(200);
    expect((await s.liste()).sonYoklama).toBe(zaman);
  });
});

describe('bütçe aşımı', () => {
  it('zaman aşımı kaydı önceki yoklamayı gölgelemez, 24 saat saatini ilerletmez; saatte bir yeniden denenir', async () => {
    const env = envanter([sahteKayit('claude', 'figma')]);
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman, butceMs: 20 });
    await s.yokla();
    const ilk = zaman;
    zaman += 25 * SAAT;
    env.d.gecikme = 80;
    expect((await s.liste({ tazele: true })).otomatikYoklandi).toBe(true);
    expect(await mcpHucre(s, 'figma', 'claude')).toMatchObject({ durum: 'hazir', kaynak: 'cli' });
    expect(s.depo.sonYoklamaZamani()).toBe(ilk);
    expect(s.yoklamaGerekli()).toBe(true);
    // Saat dolmadan otomatik yoklama tekrar başlamaz (ağ yokken her açılış süreç başlatmasın).
    expect((await s.liste({ tazele: true })).otomatikYoklandi).toBe(false);
    expect(env.d.yoklama).toBe(2);
    env.d.gecikme = 0;
    zaman += SAAT + 1;
    expect(await s.liste({ tazele: true })).toMatchObject({ otomatikYoklandi: true, yoklamaGerekli: false });
    expect(env.d.yoklama).toBe(3);
  });

  it('boş depoda zaman aşımı kaydı yine görünür', async () => {
    const env = envanter([sahteKayit('claude', 'figma')]);
    env.d.gecikme = 80;
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman, butceMs: 20 });
    expect((await s.yokla()).zamanAsimi).toBe(true);
    expect(await mcpHucre(s, 'figma', 'claude')).toMatchObject({ durum: 'bilinmiyor', kaynak: 'zaman_asimi' });
  });

  it('arkada süren envanter bitmeden yeni yoklama başlamaz (üst üste binmez)', async () => {
    const env = envanter([]);
    env.d.gecikme = 80;
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman, butceMs: 20 });
    expect((await s.yokla()).zamanAsimi).toBe(true);
    await s.yokla();
    expect(env.d.yoklama).toBe(2);
    expect(env.d.enCok).toBe(1);
  });
});

describe('bayatlık nedeni', () => {
  it('yalnız zamanla eskiyen (gözlemden yeni) yoklama koşu gözlemini düşürmez; gözlemsiz hücre "48 saat" der', async () => {
    const env = envanter([sahteKayit('claude', 'figma')]);
    const s = new YetenekServisi({
      db, envanter: env.fn, saat: () => zaman,
      ozellikYoklayici: async (sg) => (sg === 'agy' ? { surum: '1.0.0', ozellikler: ['search_web'] } : null),
    });
    expect(s.gozlemci.isle(arac('agy', 'search_web'))).not.toBeNull();
    zaman += 1000;
    await s.yokla();
    zaman += 3 * GUN;
    const l = await s.liste();
    expect(l.satirlar.find((x) => x.id === 'web_arama')?.hucreler.find((h) => h.saglayici === 'agy'))
      .toMatchObject({ durum: 'hazir', kaynak: 'kosu' });
    const figma = l.mcp.find((x) => x.id === 'figma')?.hucreler.find((h) => h.saglayici === 'claude');
    expect(figma).toMatchObject({ durum: 'bilinmiyor' });
    expect(figma?.gerekce).toMatch(/48 saatten eski/);
  });

  it('MCP sunucusu kaldırılınca (profil değişti) sonraki koşu gözlemi hücreyi hazır tutmaz', async () => {
    const env = envanter([sahteKayit('claude', 'figma')]);
    const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman });
    await s.yokla();
    zaman += SAAT;
    expect(s.gozlemci.isle(arac('claude', 'mcp__figma__get_screenshot'))).not.toBeNull();
    expect(await mcpHucre(s, 'figma', 'claude')).toMatchObject({ durum: 'hazir', kanit: 'denendi' });
    zaman += SAAT;
    env.d.kayitlar = [];
    const h = await mcpHucre(s, 'figma', 'claude');
    expect(h).toMatchObject({ durum: 'bilinmiyor' });
    expect(h?.gerekce).toMatch(/Profil ya da sürüm/);
    expect((await s.gorevOnKosulu('figma')).izin).toBe(false);
  });
});

describe('üretim sürüm kaynağı', () => {
  it('yetenekKur runtimeYolu ile runtime.json sürümlerini kullanır (yoklama öncesi)', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'ofis-runtime-'));
    try {
      const yol = join(dizin, 'runtime.json');
      await writeFile(yol, JSON.stringify({ surumler: { claude: '2.1.330', agy: '1.5.15' } }));
      const { servis } = yetenekKur({
        db, yazici: new OlayYazici(db), etkin: () => null, ofisYamlYolu: join(dizin, 'ofis.yaml'),
        kayitliSaglayicilar: () => ['claude', 'codex', 'agy'], runtimeYolu: yol,
      });
      expect(servis.surumler()).toEqual({ claude: '2.1.330', agy: '1.5.15' });
    } finally {
      await rm(dizin, { recursive: true, force: true });
    }
  });
});

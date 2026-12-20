// `yetenek.yokla` süre bütçesi, paralel sağlayıcı yoklaması ve tek uçuş (tur4 bulgu 3).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YetenekYoklaSonucuSemasi, type YetenekSaglayici } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import type { MCPEnvanterIstegi, MCPEnvanterSonucu } from '../../src/ortamlar/mcp-envanter/index.js';
import type { OzellikSonucu } from '../../src/yetenek/probe.js';
import { YetenekServisi } from '../../src/yetenek/servis.js';
import { sahteKayit, testDb } from './yardimci.js';

let db: Db;
beforeEach(() => { db = testDb(); });
afterEach(() => db.kapat());

const bekle = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const asla = <T>(): Promise<T> => new Promise<T>(() => undefined);

/** Yoklama (yokla=true) çağrılarını sayan, isteğe bağlı gecikmeli envanter. */
function envanter(gecikmeMs = 0) {
  const yoklamalar: string[][] = [];
  let suren = 0;
  let enCok = 0;
  const fn = async (i: MCPEnvanterIstegi): Promise<MCPEnvanterSonucu> => {
    if (i.yokla) {
      yoklamalar.push([...i.kaynaklar]);
      suren += 1;
      enCok = Math.max(enCok, suren);
      await bekle(gecikmeMs);
      suren -= 1;
    }
    return { zaman: 1, kayitlar: [sahteKayit('claude', 'figma')].filter((k) => i.kaynaklar.includes(k.saglayici)), saglayiciCliBaslatildi: 0 };
  };
  return { fn, yoklamalar, enCok: () => enCok };
}

describe('tek uçuş', () => {
  it('eşzamanlı elle yoklamalar birleşir; kapsanan alt küme süren uçuşa katılır', async () => {
    const env = envanter(20);
    const s = new YetenekServisi({ db, envanter: env.fn });
    const [a, b, c] = await Promise.all([s.yokla(), s.yokla(), s.yokla({ saglayicilar: ['codex'] })]);
    expect(env.yoklamalar).toHaveLength(1);
    expect(a).toBe(b);
    expect(c).toBe(a);
  });

  it('kapsanmayan istek süren uçuşu bekler (üst üste binmez), sonra kendi yoklamasını yapar', async () => {
    const env = envanter(20);
    const s = new YetenekServisi({ db, envanter: env.fn });
    const [a, b] = await Promise.all([s.yokla({ saglayicilar: ['codex'] }), s.yokla()]);
    expect(env.yoklamalar).toEqual([['codex'], ['claude', 'codex', 'agy']]);
    expect(env.enCok()).toBe(1);
    expect(a.yoklananSaglayicilar).toEqual(['codex']);
    expect(b.yoklananSaglayicilar).toHaveLength(3);
    await s.yokla();
    expect(env.yoklamalar).toHaveLength(3); // uçuş bitince yeni çağrı yeniden yoklar
  });
});

describe('paralellik ve süre bütçesi', () => {
  it('sağlayıcıların özellik yoklaması paralel; MCP aşamasıyla aynı anda başlar', async () => {
    let suren = 0;
    let enCok = 0;
    const s = new YetenekServisi({
      db, envanter: envanter(30).fn,
      ozellikYoklayici: async (): Promise<OzellikSonucu> => {
        suren += 1;
        enCok = Math.max(enCok, suren);
        await bekle(30);
        suren -= 1;
        return { surum: '1.0.0', ozellikler: [] };
      },
    });
    const once = Date.now();
    await s.yokla();
    expect(enCok).toBe(3);
    expect(Date.now() - once).toBeLessThan(80);
  });

  it('bütçe aşılınca kalan adımlar "zaman aşımı" kaynağıyla test edilmedi yazılır; biten adım korunur', async () => {
    const s = new YetenekServisi({
      db, butceMs: 30,
      envanter: async (i) => (i.yokla ? asla() : { zaman: 1, kayitlar: [], saglayiciCliBaslatildi: 0 }),
      ozellikYoklayici: async (sg: YetenekSaglayici) => (sg === 'codex' ? { surum: '1.0.0', ozellikler: ['image_gen'] } : asla()),
    });
    const r = YetenekYoklaSonucuSemasi.parse(await s.yokla());
    expect(r.zamanAsimi).toBe(true);
    expect(r.durumlar['figma:claude']).toBe('bilinmiyor');
    const l = await s.liste();
    const figma = l.mcp.find((x) => x.id === 'figma')?.hucreler.find((h) => h.saglayici === 'claude');
    expect(figma).toMatchObject({ durum: 'bilinmiyor', kaynak: 'zaman_asimi' });
    expect(figma?.gerekce).toMatch(/süre sınırını aştı/);
    const resim = l.satirlar.find((x) => x.id === 'resim_uret')?.hucreler;
    expect(resim?.find((h) => h.saglayici === 'codex')?.durum).toBe('hazir');
    expect(resim?.find((h) => h.saglayici === 'agy')).toMatchObject({ durum: 'bilinmiyor', kaynak: 'zaman_asimi' });
  });

  it('yoklayıcı hataları sonuçta yüzeye çıkar', async () => {
    const s = new YetenekServisi({
      db, envanter: envanter().fn,
      ozellikYoklayici: async (sg) => {
        if (sg === 'claude') throw new Error('patladı');
        return sg === 'agy' ? { surum: null, ozellikler: [], denetlenen: [], hatalar: ['agy --help başarısız (çıkış kodu 1).'] } : null;
      },
    });
    const r = YetenekYoklaSonucuSemasi.parse(await s.yokla());
    expect(r.hatalar).toEqual([
      { saglayici: 'claude', mesaj: 'Özellik yoklaması başarısız oldu.' },
      { saglayici: 'agy', mesaj: 'agy --help başarısız (çıkış kodu 1).' },
    ]);
    expect(r.zamanAsimi).toBeUndefined();
  });
});

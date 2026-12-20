// Claude akış girdisi: çok turlu koşu, ara mesaj, kümülatif kullanım ve string kipiyle eşdeğerlik.
import type { KosuOlayi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { ClaudeAdaptor, ilkPrompt } from '../../../src/adapters/claude/claudeAdaptor.js';
import { GirdiKuyrugu } from '../../../src/adapters/claude/girdi.js';
import { INIT, akisQuery, asistan, sonuc, tik } from './akisYardimci.js';
import { kosu, sahteQuery } from './yardimci.js';

const SORU = { questions: [{ question: 'Hangisi?', header: 'Yön', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] };

function tssiz(olaylar: readonly KosuOlayi[]) {
  return olaylar.map(o => Object.fromEntries(Object.entries(o).filter(([anahtar]) => anahtar !== 'ts')));
}

function sayac(olaylar: readonly KosuOlayi[], tur: KosuOlayi['type']) {
  return olaylar.filter(o => o.type === tur).length;
}

describe('Claude akış girdisi', () => {
  it('tek mesaj: AsyncIterable tek kullanıcı mesajı verir, olay dizisi string kipiyle aynı', async () => {
    const mesajlar = [INIT, asistan('merhaba'), sonuc('bitti', { total_cost_usd: 0.01 })];
    const t = kosu({ prompt: '/kaçış denemesi' });
    const s = akisQuery();
    const akisOlaylari: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true, simdi: () => 1 }).baslat(t, o => akisOlaylari.push(o));
    await s.it(...mesajlar);
    const akisSonuc = await kosan.bitti;
    expect(typeof s.query.mock.calls[0]?.[0].prompt).not.toBe('string');
    expect(s.alinan).toEqual([{ type: 'user', message: { role: 'user', content: ilkPrompt(t) }, parent_tool_use_id: null }]);

    const { query } = sahteQuery(mesajlar);
    const stringOlaylari: KosuOlayi[] = [];
    const stringSonuc = await new ClaudeAdaptor({ query, simdi: () => 1 }).baslat(t, o => stringOlaylari.push(o)).bitti;
    expect(typeof query.mock.calls[0]?.[0].prompt).toBe('string');
    expect(tssiz(akisOlaylari)).toEqual(tssiz(stringOlaylari));
    expect(akisSonuc).toEqual(stringSonuc);
  });

  it('iki tur: tur sürerken ara mesaj; tek started, tek done (2. result), bilgi mesaj bir kez', async () => {
    const s = akisQuery();
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), o => olaylar.push(o));
    await s.it(INIT, asistan('bir'));
    expect(kosan.mesajGonder?.('şunu da ekle')).toBe('iletildi');
    await tik();
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'şunu da ekle']);
    await s.it(sonuc('bir'), INIT, asistan('iki'), sonuc('iki'));
    const son = await kosan.bitti;
    expect(son).toMatchObject({ durum: 'tamam', rapor: 'iki', sessionId: 'claude-oturum' });
    expect(sayac(olaylar, 'started')).toBe(1);
    expect(olaylar.filter(o => o.type === 'done')).toMatchObject([{ rapor: 'iki' }]);
    expect(olaylar.filter(o => o.type === 'bilgi')).toEqual([expect.objectContaining({ tur: 'mesaj', metin: 'Ara mesaj iletildi' })]);
    expect(JSON.stringify(olaylar)).not.toContain('şunu da ekle');
    expect(olaylar.map(o => o.type).filter(x => x === 'text')).toHaveLength(2);
  });

  it('ara mesajın turu sürerken yeni ara mesaj alınır; koşu her mesajın result\'ı gelince biter', async () => {
    const s = akisQuery();
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), o => olaylar.push(o));
    await s.it(INIT);
    kosan.mesajGonder?.('iki');
    await s.it(sonuc('bir'), INIT);
    expect(kosan.mesajGonder?.('üç')).toBe('iletildi');
    await s.it(sonuc('iki'), INIT);
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(0);
    await s.it(sonuc('üç'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'üç' });
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'iki', 'üç']);
    expect(kosan.mesajGonder?.('geç')).toBe('kapali');
  });

  it('ara tur hatası son turu bozmaz; son tur hatasında önceki rapor yayılmaz', async () => {
    const s = akisQuery();
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), o => olaylar.push(o));
    await s.it(INIT);
    kosan.mesajGonder?.('iki');
    await s.it(sonuc('bir'), INIT, { type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 'claude-oturum' });
    expect(await kosan.bitti).toMatchObject({ durum: 'hata', rapor: '' });
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(0);
    expect(olaylar.filter(o => o.type === 'error')).toHaveLength(1);
  });

  it('ara result\'tan sonra yeni tur açılıp result\'sız kapanırsa koşu hata', async () => {
    const s = akisQuery();
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), () => undefined);
    await s.it(INIT);
    kosan.mesajGonder?.('iki');
    await s.it(sonuc('bir'), INIT, asistan('yarım'));
    await s.bitir();
    expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'Claude akışı sonuç mesajı olmadan kapandı.' });
  });

  it('katlanmış ara mesaj: yeni tur başlamazsa boşta süresinde girdi kapanır, son ara result raporlanır', async () => {
    const s = akisQuery();
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true, bostaBeklemeMs: 5 }).baslat(kosu(), o => olaylar.push(o));
    await s.it(INIT);
    kosan.mesajGonder?.('iki');
    await s.it(sonuc('bir ve iki'));
    await new Promise(coz => setTimeout(coz, 20));
    expect(kosan.mesajGonder?.('geç')).toBe('kapali');
    await s.bitir();
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'bir ve iki' });
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(1);
  });

  it.each([
    ['kümülatif total_cost_usd: son değer', [{ total_cost_usd: 0.1 }, { total_cost_usd: 0.3 }], 0.3, undefined],
    ['model_usage_since_last_result: turların toplamı', [
      { model_usage_since_last_result: { m: { inputTokens: 10, outputTokens: 5, costUSD: 0.1 } } },
      { model_usage_since_last_result: { m: { inputTokens: 20, outputTokens: 7, costUSD: 0.2 } } },
    ], 0.3, { in: 30, out: 12 }],
    ['fark alanında costUSD yok: maliyet kümülatif toplamın son değeri, token fark toplamı', [
      { total_cost_usd: 0.1, model_usage_since_last_result: { m: { inputTokens: 10, outputTokens: 5 } } },
      { total_cost_usd: 0.3, model_usage_since_last_result: { m: { inputTokens: 20, outputTokens: 7 } } },
    ], 0.3, { in: 30, out: 12 }],
  ])('maliyet — %s', async (_ad, ekler, maliyet, tokenlar) => {
    const s = akisQuery();
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), o => olaylar.push(o));
    await s.it(INIT);
    kosan.mesajGonder?.('ikinci');
    await s.it(sonuc('bir', ekler[0]), INIT, sonuc('iki', ekler[1]));
    await s.bitir();
    const { kullanim } = await kosan.bitti;
    expect(kullanim?.costUsd).toBeCloseTo(maliyet, 10);
    if (tokenlar) expect(kullanim).toMatchObject(tokenlar);
    expect(sayac(olaylar, 'usage')).toBe(2);
  });

  it('sessiz result ya da iptalden sonra mesajGonder kapali döner, fırlatmaz', async () => {
    const s = akisQuery();
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), () => undefined);
    await s.it(INIT, sonuc('tamam'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'tamam' });
    expect(kosan.mesajGonder?.('geç')).toBe('kapali');
    expect(s.alinan).toHaveLength(1);

    const s2 = akisQuery();
    const kosan2 = new ClaudeAdaptor({ query: s2.query, akisGirdisi: true }).baslat(kosu(), () => undefined);
    await s2.it(INIT);
    await kosan2.iptal();
    expect(await kosan2.bitti).toMatchObject({ durum: 'iptal' });
    expect(() => kosan2.mesajGonder?.('geç')).not.toThrow();
    expect(kosan2.mesajGonder?.('geç')).toBe('kapali');
  });

  it('1. turdaki AskUserQuestion sorusu iki turlu koşunun son done\'una sızmaz; tek turda vardır', async () => {
    const soruSor = async (s: ReturnType<typeof akisQuery>) => {
      await s.secenekler()?.canUseTool?.('AskUserQuestion', SORU, { signal: new AbortController().signal, toolUseID: 'a-1' });
    };
    const s = akisQuery();
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true }).baslat(kosu(), o => olaylar.push(o));
    await s.it(INIT);
    await soruSor(s);
    kosan.mesajGonder?.('cevap şu');
    await s.it(sonuc('bir'), INIT, sonuc('iki'));
    await s.bitir();
    await kosan.bitti;
    expect(olaylar.find(o => o.type === 'done')).not.toHaveProperty('soru');

    const s1 = akisQuery();
    const tekOlaylar: KosuOlayi[] = [];
    const tek = new ClaudeAdaptor({ query: s1.query, akisGirdisi: true }).baslat(kosu(), o => tekOlaylar.push(o));
    await s1.it(INIT);
    await soruSor(s1);
    await s1.it(sonuc('bir'));
    await tek.bitti;
    expect(tekOlaylar.find(o => o.type === 'done')).toHaveProperty('soru.sorular.0.soru', 'Hangisi?');
  });

  it('komut koşusu ve araçsız koşu string prompt ile yürür; tutamaçta ara mesaj üyesi yok', async () => {
    for (const t of [kosu({ prompt: '/compact', resumeSessionId: 'eski' }), kosu({ erisim: 'aracsiz' })]) {
      const { query } = sahteQuery();
      const kosan = new ClaudeAdaptor({ query, akisGirdisi: true }).baslat(t, () => undefined);
      await kosan.bitti;
      expect(typeof query.mock.calls[0]?.[0].prompt).toBe('string');
      expect(kosan.mesajGonder).toBeUndefined();
      expect(kosan.yumusakKes).toBeUndefined();
      expect('mesajGonder' in kosan).toBe(false);
    }
  });

  it('yetenekler.araMesaj yalnız akisGirdisi açıkken true', () => {
    const { query } = sahteQuery();
    expect(new ClaudeAdaptor({ query, akisGirdisi: true }).yetenekler.araMesaj).toBe(true);
    expect(new ClaudeAdaptor({ query }).yetenekler).not.toHaveProperty('araMesaj');
    expect(new ClaudeAdaptor({ query, akisGirdisi: false }).yetenekler).not.toHaveProperty('araMesaj');
  });
});

describe('GirdiKuyrugu', () => {
  it('SDK çektikçe verir, bekletileni birak()\'a dek tutar, kapat() iterator\'ı bitirir', async () => {
    const g = new GirdiKuyrugu(new AbortController().signal);
    const it = g[Symbol.asyncIterator]();
    expect(g.ekle('bir')).toBe('iletildi');
    expect(await it.next()).toMatchObject({ done: false, value: { message: { content: 'bir' } } });
    expect(g.beklet('yön')).toBe(true);
    expect(g.beklet('ikinci')).toBe(false);
    const sonraki = it.next();
    await tik();
    g.birak();
    expect(await sonraki).toMatchObject({ value: { message: { content: 'yön' } } });
    g.beklet('atılacak');
    g.bekletileniAt();
    expect(g.birak()).toBe('yok');
    g.kapat();
    expect(await it.next()).toMatchObject({ done: true });
    expect(g.ekle('geç')).toBe('kapali');
    expect(g.eklenen).toBe(2);
  });

  it('abort sinyali bekleyen iterator\'ı bitirir', async () => {
    const ac = new AbortController();
    const g = new GirdiKuyrugu(ac.signal);
    const sonraki = g[Symbol.asyncIterator]().next();
    ac.abort();
    expect(await sonraki).toMatchObject({ done: true });
    expect(g.acik).toBe(false);
  });
});

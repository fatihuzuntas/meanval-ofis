// Claude yumuşak kesme: interrupt sonrası kesilmiş tur hata değil `bilgi` 'kesildi'; yönlendirme aynı oturumda sıradaki tur olur.
import type { KosuOlayi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { INIT, akisQuery, asistan, kesilmis, sonuc, tik } from './akisYardimci.js';
import { kosu } from './yardimci.js';

function baslat(s: ReturnType<typeof akisQuery>, ek: Partial<ConstructorParameters<typeof ClaudeAdaptor>[0]> = {}) {
  const olaylar: KosuOlayi[] = [];
  const kosan = new ClaudeAdaptor({ query: s.query, akisGirdisi: true, ...ek }).baslat(kosu(), o => olaylar.push(o));
  return { kosan, olaylar };
}

describe('Claude yumuşak kesme', () => {
  it.each(['aborted_streaming', 'aborted_tools'] as const)('interrupt → kesilmiş tur (%s) bilgi olur, yönlendirme sonra verilir', async neden => {
    const s = akisQuery();
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, asistan('1'));
    expect(await kosan.yumusakKes?.('yeni yön')).toBe(true);
    expect(s.interrupt).toHaveBeenCalledTimes(1);
    await tik();
    expect(s.alinan).toHaveLength(1);
    expect(kosan.mesajGonder?.('araya')).toBe('kapali');
    expect(await kosan.yumusakKes?.('ikinci kesme')).toBe(false);

    await s.it(kesilmis(neden));
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yeni yön']);
    expect(olaylar.some(o => o.type === 'error')).toBe(false);
    expect(olaylar.filter(o => o.type === 'bilgi')).toEqual([
      expect.objectContaining({ tur: 'kesildi', metin: 'Tur kesildi; yönlendirme iletildi' }),
    ]);

    await s.it(INIT, asistan('devam'), sonuc('devam'));
    const son = await kosan.bitti;
    expect(son).toMatchObject({ durum: 'tamam', rapor: 'devam', sessionId: 'claude-oturum' });
    expect(s.interrupt).toHaveBeenCalledTimes(1);
    expect(olaylar.filter(o => o.type === 'started')).toHaveLength(1);
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(1);
  });

  it('kesme tur bittikten sonra ulaşırsa başarılı result da kesilmiş tur sayılır', async () => {
    const s = akisQuery();
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT);
    await kosan.yumusakKes?.('yön');
    await s.it(sonuc('erken bitti'));
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(0);
    expect(olaylar.find(o => o.type === 'bilgi')).toMatchObject({ tur: 'kesildi' });
    await s.it(INIT, sonuc('yönlendirildi'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yönlendirildi' });
  });

  it('kesme bildirimi yokken kesilmiş result bugünkü gibi hatadır', async () => {
    const s = akisQuery();
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, kesilmis('aborted_streaming'));
    expect(await kosan.bitti).toMatchObject({ durum: 'hata' });
    expect(olaylar.some(o => o.type === 'error')).toBe(true);
    expect(olaylar.some(o => o.type === 'bilgi')).toBe(false);
  });

  it.each([
    ['interrupt yok', { interrupt: false as const }],
    ['interrupt reddeder', { interrupt: async (): Promise<unknown> => { throw new Error('desteklenmiyor'); } }],
  ])('%s: yumusakKes false, mesaj verilmez, koşu etkilenmeden biter', async (_ad, secenek) => {
    const s = akisQuery(secenek);
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, asistan('1'));
    expect(await kosan.yumusakKes?.('yön')).toBe(false);
    await s.it(sonuc('tamam'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'tamam' });
    expect(s.alinan).toHaveLength(1);
    expect(olaylar.some(o => o.type === 'bilgi')).toBe(false);
  });

  it('kesmede bekleyen onay kartı izinsiz kapanır; ara mesaj onay çözmez', async () => {
    const s = akisQuery();
    const degerlendir = () => ({ tur: 'mcp.dis' as const, ozet: 'Dış eylem' });
    const { kosan, olaylar } = baslat(s, { kalkan: { degerlendir } });
    await s.it(INIT);
    const arac = s.secenekler()?.canUseTool?.('mcp__dis__yaz', { x: 1 }, { signal: new AbortController().signal, toolUseID: 'arac-1' });
    await tik();
    const kart = olaylar.find(o => o.type === 'waiting_permission');
    expect(kart).toBeDefined();
    expect(kosan.mesajGonder?.('beklemeden devam')).toBe('iletildi');
    await tik();
    expect(olaylar.some(o => o.type === 'permission_resolved')).toBe(false);

    expect(await kosan.yumusakKes?.('yön')).toBe(true);
    expect(await arac).toMatchObject({ behavior: 'deny' });
    expect(olaylar.filter(o => o.type === 'permission_resolved')).toMatchObject([
      { reqId: kart?.type === 'waiting_permission' ? kart.reqId : '', izin: false },
    ]);
    // Kuyruktaki ara mesaj kesmeden sağ çıkar ve kendi turunu koşar; koşu yönlendirmenin result'ını bekler.
    await s.it(kesilmis('aborted_tools'), INIT, sonuc('ara mesaj turu'));
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(0);
    await s.it(INIT, sonuc('yönlendirildi'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yönlendirildi' });
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'beklemeden devam', 'yön']);
  });

  it('kesme sürerken ara mesaj ve ikinci yönlendirme alınmaz, tutamaç meşgul bildirir', async () => {
    const s = akisQuery();
    const { kosan } = baslat(s);
    await s.it(INIT);
    expect(kosan.mudahaleMesgul?.()).toBe(false);
    expect(await kosan.yumusakKes?.('bir')).toBe(true);
    expect(kosan.mudahaleMesgul?.()).toBe(true);
    expect(await kosan.yumusakKes?.('iki')).toBe(false);
    await s.it(kesilmis('aborted_streaming'));
    expect(kosan.mudahaleMesgul?.()).toBe(false);
    await s.it(INIT, sonuc('bir'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'bir' });
  });

  it('kesilen tur kesilme dışı hatayla biterse yönlendirme yine verilir; önceki tur hatası sonucu bozmaz', async () => {
    const s = akisQuery();
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, { type: 'assistant', session_id: 'claude-oturum', error: 'server_error', message: { content: [{ type: 'text', text: 'API Error 529' }] } });
    expect(await kosan.yumusakKes?.('yön')).toBe(true);
    await s.it({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 'claude-oturum', terminal_reason: 'max_turns' });
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yön']);
    await s.it(INIT, sonuc('yönlendirildi'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yönlendirildi' });
    expect(olaylar.find(o => o.type === 'bilgi')).toMatchObject({ tur: 'kesildi' });
  });

  it('kesme beklerken api_error kesilme sayılmaz; yönlendirme turu result\'sız kapanırsa koşu hata', async () => {
    const s = akisQuery();
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT);
    await kosan.yumusakKes?.('yön');
    await s.it({
      type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'claude-oturum',
      terminal_reason: 'api_error', errors: ['API Error'],
    });
    expect(olaylar.filter(o => o.type === 'error')).toHaveLength(0);
    await s.bitir();
    expect(await kosan.bitti).toMatchObject({ durum: 'hata' });
  });

  it('yönlendirme turu result\'sız kapanırsa koşu tamam değil hata olur', async () => {
    const s = akisQuery();
    const { kosan } = baslat(s);
    await s.it(INIT);
    await kosan.yumusakKes?.('yön');
    await s.it(kesilmis('aborted_streaming'), INIT, asistan('yarım'));
    await s.bitir();
    expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'Claude akışı sonuç mesajı olmadan kapandı.' });
  });

  it('yönlendirme turu zaman aşımı sayacını baştan başlatır', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const s = akisQuery();
      const { kosan } = baslat(s);
      await s.it(INIT);
      vi.advanceTimersByTime(50_000);
      await kosan.yumusakKes?.('yön');
      await s.it(kesilmis('aborted_streaming'));
      vi.advanceTimersByTime(50_000);
      await s.it(INIT, sonuc('yönlendirildi'));
      expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yönlendirildi' });
    } finally {
      vi.useRealTimers();
    }
  });
});

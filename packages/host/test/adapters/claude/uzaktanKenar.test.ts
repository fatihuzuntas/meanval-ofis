import type { KosuOlayi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { ClaudeOlayEsleyici } from '../../../src/adapters/claude/olay.js';
import { INIT, akisQuery, asistan, kesilmis, komut, sonuc, tik } from './akisYardimci.js';
import { kosu } from './yardimci.js';

function baslat(uzaktan = true) {
  const s = akisQuery({ enableRemoteControl: async acik => acik ? { session_url: 'https://claude.ai/code/session_1' } : {} });
  const olaylar: KosuOlayi[] = [];
  const kosan = new ClaudeAdaptor({
    query: s.query, akisGirdisi: true, uzaktanAcik: () => uzaktan, uzakBostaMs: 60_000,
  }).baslat(kosu(), o => olaylar.push(o));
  return { s, kosan, olaylar };
}

describe('Claude Remote Control kenar durumları', () => {
  it('asistan rate_limit hatası bir kez eşlenir ve bitişte bir kez yayılır', async () => {
    const esle = vi.spyOn(ClaudeOlayEsleyici.prototype, 'esle');
    try {
      const { s, kosan, olaylar } = baslat();
      const hata = { ...asistan('limit'), error: 'rate_limit' };
      await s.it(INIT, komut('u-1', 'queued'), hata, sonuc('x'));
      const erkenHatalar = olaylar.filter(o => o.type === 'error');
      await s.it(komut('u-1', 'started'), INIT, sonuc('uzak'), komut('u-1', 'completed'));
      await s.bitir();

      expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'limit' });
      expect.soft(esle.mock.calls.filter(([m]) => m === hata)).toHaveLength(1);
      expect.soft(erkenHatalar).toHaveLength(0);
      expect(olaylar.filter(o => o.type === 'error')).toMatchObject([{ mesaj: 'limit' }]);
    } finally {
      esle.mockRestore();
    }
  });

  it('RC kapalıyken asistan hatası result öncesinde yayılır', async () => {
    const { s, kosan, olaylar } = baslat(false);
    await s.it(INIT, komut('u-1', 'queued'), { ...asistan('limit'), error: 'rate_limit' });
    expect(olaylar.filter(o => o.type === 'error')).toMatchObject([{ mesaj: 'limit' }]);
    await s.it(sonuc('x'));
    expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'limit' });
    expect(olaylar.filter(o => o.type === 'error')).toHaveLength(1);
  });

  it('sonraki başarılı yerel tur eski asistan hatasını temizler', async () => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'queued'), { ...asistan('API Error 529'), error: 'server_error' });
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    await s.it(sonuc('x'), komut('u-1', 'started'), INIT, sonuc('uzak'), komut('u-1', 'completed'));
    await s.it(INIT, sonuc('tamam'));
    await s.bitir();

    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'tamam' });
    expect(olaylar.filter(o => o.type === 'error')).toHaveLength(0);
  });

  it.each([
    ['assistant', [{ ...asistan('API Error 529'), error: 'server_error' }]],
    ['result', []],
  ])('kesilen turun %s hatası başarılı yönlendirmeyi bozmaz', async (_ad, cerceveler) => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'refused'), ...cerceveler);
    expect(await kosan.yumusakKes?.('yön')).toBe(true);
    await s.it(sonuc('tur sınırı', { is_error: true, subtype: 'error_max_turns' }), INIT, sonuc('tamam'));
    await s.bitir();

    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'tamam' });
    expect(olaylar.filter(o => o.type === 'error')).toHaveLength(0);
  });

  it.each(['completed', 'cancelled'] as const)('uzak %s sonrası geciken kesme sonucu yönlendirme turunu kapatmaz', async terminal => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'queued'), sonuc('bir'), komut('u-1', 'started'), INIT);
    expect(await kosan.yumusakKes?.('yön-1')).toBe(true);
    await s.it(komut('u-1', terminal));
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yön-1']);
    await s.it({ ...kesilmis('aborted_streaming'), total_cost_usd: 0.05 });
    expect(olaylar.filter(o => o.type === 'usage').at(-1)?.costUsd).toBe(0.05);
    await s.it(INIT, sonuc('yön cevabı', { total_cost_usd: 0.05 }));
    await s.bitir();

    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yön cevabı', kullanim: { costUsd: 0.05 } });
    expect(olaylar.filter(o => o.type === 'bilgi' && o.tur === 'kesildi')).toHaveLength(1);
    expect(olaylar.filter(o => o.type === 'error')).toHaveLength(0);
  });

  it('geciken uzak sonuç ikinci kesmenin yönlendirmesini erken bırakmaz', async () => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'queued'), sonuc('bir'), komut('u-1', 'started'), INIT);
    expect(await kosan.yumusakKes?.('yön-1')).toBe(true);
    await s.it(komut('u-1', 'completed'));
    expect(await kosan.yumusakKes?.('yön-2')).toBe(true);
    await s.it(kesilmis('aborted_streaming'));
    const gecikenSonrasi = s.alinan.map(m => m.message.content);
    const mesgul = kosan.mudahaleMesgul?.();
    await s.it(INIT, kesilmis('aborted_streaming'));
    await s.it(INIT, sonuc('son yön'));
    await s.bitir();

    expect(gecikenSonrasi).toEqual(['Görev metni', 'yön-1']);
    expect(mesgul).toBe(true);
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yön-1', 'yön-2']);
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'son yön' });
    expect(olaylar.filter(o => o.type === 'bilgi' && o.tur === 'kesildi')).toHaveLength(2);
  });

  it('terminalsiz kuyruk kaydı EOF geldiğinde tamamlanan yerel raporu düşürmez', async () => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'));
    await s.bitir();

    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
    expect(olaylar.filter(o => o.type === 'done')).toMatchObject([{ rapor: 'yerel' }]);
  });

  it('yerel hatada kuyruktaki uzak komut beklenir ve EOF yerel hatayı korur', async () => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel hata', { is_error: true, subtype: 'error_max_turns' }));
    expect(await Promise.race([kosan.bitti, tik().then(() => 'açık')])).toBe('açık');
    await s.bitir();

    expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'yerel hata' });
    expect(olaylar.filter(o => o.type === 'error')).toMatchObject([{ mesaj: 'yerel hata' }]);
  });

  it('kuyruktaki yerel tur init öncesinde kesilebilir', async () => {
    const { s, kosan, olaylar } = baslat();
    await s.it(INIT, komut('u-1', 'refused'));
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    await s.it(sonuc('bir'));
    expect(await kosan.yumusakKes?.('yön')).toBe(true);
    await tik();
    const kesmeSonrasi = s.alinan.map(m => m.message.content);
    await s.it(INIT, kesilmis('aborted_streaming'));
    await s.it(INIT, sonuc('son yön'));
    await s.bitir();

    expect(s.interrupt).toHaveBeenCalledTimes(1);
    expect(kesmeSonrasi).toEqual(['Görev metni', 'iki']);
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'son yön' });
    expect(olaylar.filter(o => o.type === 'bilgi' && o.tur === 'kesildi')).toHaveLength(1);
  });
});

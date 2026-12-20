// Claude Remote Control: açma/kapama, adres süzgeci, ortam bayrağı ve claude.ai turlarının muhasebesi.
import type { KosuOlayi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { bostayaKadar, uzaktanAdi, uzaktanAdresi, uzaktanOrtami } from '../../../src/adapters/claude/uzaktan.js';
import { INIT, akisQuery, asistan, komut, sonuc, tik } from './akisYardimci.js';
import { kosu } from './yardimci.js';

const ADRES = 'https://claude.ai/code/session_01Abc';
const BAYRAK = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC';

const SURUYOR = 'sürüyor';
const uyu = (ms: number) => new Promise(coz => setTimeout(coz, ms));

function durum(kosan: { bitti: Promise<unknown> }, ms: number): Promise<unknown> {
  return Promise.race([kosan.bitti, uyu(ms).then(() => SURUYOR)]);
}

function rcYaniti(url: string = ADRES) {
  return async (acik: boolean): Promise<unknown> => acik ? { session_url: url, connect_url: 'https://claude.ai/code?environment=' } : {};
}

function baslat(
  s: ReturnType<typeof akisQuery>, ek: Partial<ConstructorParameters<typeof ClaudeAdaptor>[0]> = {}, t = kosu(),
) {
  const olaylar: KosuOlayi[] = [];
  const oturum = vi.fn<(t: unknown, url: string | null) => void>();
  const kosan = new ClaudeAdaptor({
    query: s.query, akisGirdisi: true, uzaktanAcik: () => true, uzaktanOturum: oturum, uzakBostaMs: 40, ...ek,
  }).baslat(t, o => olaylar.push(o));
  return { kosan, olaylar, oturum };
}

/** claude.ai'den bir tam tur (ölçülen sıra). */
function uzakTur(uuid: string, metin: string, ek: Record<string, unknown> = {}) {
  return [
    komut(uuid, 'queued'), komut(uuid, 'started'), INIT, asistan(metin),
    { type: 'system', subtype: 'post_turn_summary' }, sonuc(metin, ek), komut(uuid, 'completed'),
  ];
}

describe('uzaktan yardımcıları', () => {
  it('ad redakte ve en çok 80 karakter; runId ilk 8', () => {
    expect(uzaktanAdi({ calisanId: 'gelistirici', runId: '0123456789abcdef' })).toBe('Ofis · gelistirici · 01234567');
    expect(uzaktanAdi({ calisanId: 'x'.repeat(200), runId: 'r' }).length).toBe(80);
  });

  it('yalnız kimlik bilgisiz claude.ai/code adresi kabul edilir', () => {
    expect(uzaktanAdresi(ADRES)).toBe(ADRES);
    for (const kotu of [
      'http://claude.ai/code/session_1', 'https://evil.ai/code/session_1', 'https://claude.ai.evil.com/code/x',
      'https://u:p@claude.ai/code/x', 'https://claude.ai:8443/code/x', 'https://claude.ai/code/x?token=abc',
      'https://claude.ai/code/x#a', 'https://claude.ai/settings', 'yok', '', 42, undefined,
    ]) expect(uzaktanAdresi(kotu)).toBeNull();
  });

  it('bostayaKadar: boşluk adımı bitirir, biten adımdan sonra sinyal etkisiz', async () => {
    const ac = new AbortController();
    expect(await bostayaKadar(Promise.resolve({ done: false, value: 1 }), ac.signal)).toEqual({ done: false, value: 1 });
    const asili = bostayaKadar(new Promise<IteratorResult<unknown>>(() => undefined), ac.signal);
    ac.abort();
    expect(await asili).toEqual({ done: true, value: undefined });
    expect(await bostayaKadar(Promise.resolve({ done: false, value: 2 }), ac.signal)).toEqual({ done: true, value: undefined });
  });

  it('ortam: yalnız zorunlu olmayan trafik bayrağı kalkar, girdi değişmez', () => {
    const env = { [BAYRAK]: '1', DISABLE_TELEMETRY: '1' };
    expect(uzaktanOrtami(env)).toEqual({ DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1' });
    expect(env[BAYRAK]).toBe('1');
  });
});

describe('Claude Remote Control koşusu', () => {
  it('uzaktanAcik false → RC çağrılmaz, bayrak kalır, koşu ilk result ile biter', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, oturum } = baslat(s, { uzaktanAcik: () => false });
    await s.it(INIT, asistan('bir'), sonuc('bir'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'bir' });
    expect(s.enableRemoteControl).not.toHaveBeenCalled();
    expect(oturum).not.toHaveBeenCalled();
    expect(s.secenekler()?.env?.[BAYRAK]).toBe('1');
  });

  it('RC ilk init\'ten sonra, ilk result\'tan önce açılır; adres olaya girmez', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const t = kosu({ runId: 'kosu-uzak-12345' });
    const { kosan, olaylar, oturum } = baslat(s, {}, t);
    await s.it(INIT);
    await tik();
    expect(s.secenekler()?.env?.[BAYRAK]).toBeUndefined();
    expect(s.enableRemoteControl).toHaveBeenCalledWith(true, 'Ofis · calisan-1 · kosu-uza');
    expect(oturum).toHaveBeenCalledWith(t, ADRES);
    expect(olaylar.filter(o => o.type === 'bilgi')).toEqual([expect.objectContaining({ tur: 'uzaktan' })]);
    expect(JSON.stringify(olaylar)).not.toContain('session_01Abc');
    await s.it(INIT, sonuc('bir'));
    await kosan.bitti;
    expect(s.enableRemoteControl?.mock.calls.filter(c => c[0])).toHaveLength(1);
  });

  it('RC açık, uzak komut yok → koşu yerel result\'ta boşta beklemeden biter', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar, oturum } = baslat(s, { uzakBostaMs: 600_000 });
    const bas = performance.now();
    await s.it(INIT, asistan('bir'), sonuc('bir'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'bir' });
    expect(performance.now() - bas).toBeLessThan(1_000);
    expect(olaylar.filter(o => o.type === 'done')).toMatchObject([{ rapor: 'bir' }]);
    expect(s.enableRemoteControl).toHaveBeenLastCalledWith(false);
    expect(oturum).toHaveBeenLastCalledWith(expect.anything(), null);
  });

  it('yerel tur sürerken uzak komut → boşta kipi: tamam, tek done, uzak maliyet ve devam metni', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, asistan('yerel'), komut('u-1', 'queued'), sonuc('yerel', { total_cost_usd: 0.01 }));
    expect(olaylar.some(o => o.type === 'done')).toBe(false);
    await s.it(...uzakTur('u-1', 'uzak cevap', { total_cost_usd: 0.05 }).slice(1));
    const son = await kosan.bitti;
    expect(son).toMatchObject({ durum: 'tamam', rapor: "yerel\n\nclaude.ai'den devam: uzak cevap", kullanim: { costUsd: 0.05 } });
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(1);
    expect(olaylar.some(o => o.type === 'error')).toBe(false);
  });

  it('yerel hatadan sonra kuyruktaki uzak komut çalışır', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel hata', { is_error: true, subtype: 'error_max_turns' }));
    await s.it(...uzakTur('u-1', 'uzak cevap', { total_cost_usd: 0.05 }).slice(1));
    expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'yerel hata', kullanim: { costUsd: 0.05 } });
    expect(olaylar.some(o => o.type === 'done')).toBe(false);
  });

  it('claude.ai\'de Stop (hatalı uzak result) koşuyu düşürmez', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'));
    await s.it(komut('u-1', 'started'), INIT, asistan('yarım'), {
      type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'claude-oturum', total_cost_usd: 0,
    }, komut('u-1', 'completed'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
    expect(olaylar.some(o => o.type === 'error')).toBe(false);
  });

  it('kuyruktaki yerel mesaj uzak result yüzünden düşmez', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('bir'));
    await s.it(komut('u-1', 'started'), INIT);
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    await tik();
    await s.it(asistan('uzak'), sonuc('uzak'), komut('u-1', 'completed'));
    expect(olaylar.some(o => o.type === 'done')).toBe(false);
    expect(await durum(kosan, 100)).toBe(SURUYOR);
    await s.it(INIT, asistan('iki'), sonuc('iki'));
    // Uzak result son yerel result'tan önce geldi: devam eki yok.
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'iki' });
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'iki']);
  });

  it('uzak tur sürerken boşluk dolmaz; iptal edilen komut boşluğu yeniden başlatır', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s);
    let bitti = false;
    void kosan.bitti.then(() => { bitti = true; });
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'));
    await s.it(komut('u-1', 'started'), INIT);
    await new Promise(coz => setTimeout(coz, 80));
    expect(bitti).toBe(false);
    await s.it(komut('u-2', 'queued'), sonuc('uzak'), komut('u-1', 'completed'), komut('u-2', 'cancelled'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: "yerel\n\nclaude.ai'den devam: uzak" });
  });

  it('boşta beklerken sert zaman aşımı duraklar', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const t = kosu({ tavan: { maxTurns: 8, zamanAsimiDk: 0.001 } });
    const { kosan } = baslat(s, { uzakBostaMs: 150 }, t);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'), komut('u-1', 'cancelled'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
  });

  it.each([
    ['ret', async (): Promise<unknown> => { throw new Error('bridge yok'); }],
    ['claude.ai dışı adres', rcYaniti('https://evil.example/code/x')],
  ])('açma hatası (%s) koşuyu düşürmez', async (_ad, rc) => {
    const s = akisQuery({ enableRemoteControl: rc });
    const { kosan, olaylar, oturum } = baslat(s, { uzakBostaMs: 60_000 });
    await s.it(INIT, asistan('bir'), sonuc('bir'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'bir' });
    expect(oturum).not.toHaveBeenCalled();
    expect(olaylar.some(o => o.type === 'bilgi' || o.type === 'error')).toBe(false);
    expect(olaylar.filter(o => o.type === 'done')).toHaveLength(1);
  });

  it('iptal boşta beklerken hemen biter, adres alıcısına null gider', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, oturum } = baslat(s, { uzakBostaMs: 60_000 });
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'));
    await kosan.iptal();
    expect(await kosan.bitti).toMatchObject({ durum: 'iptal' });
    expect(s.enableRemoteControl).toHaveBeenCalledTimes(1);
    expect(oturum).toHaveBeenLastCalledWith(expect.anything(), null);
  });

  it.each([
    ['queued + cancelled', [komut('u-1', 'queued'), komut('u-1', 'cancelled')]],
    ['refused', [komut('u-1', 'refused')]],
  ])('yerel tur sürerken uzak komut düşerse (%s) boşluk kurulmaz', async (_ad, cerceveler) => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, asistan('yerel başladı'), ...cerceveler);
    expect(await durum(kosan, 200)).toBe(SURUYOR);
    await s.it(sonuc('yerel'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
    expect(olaylar.some(o => o.type === 'error')).toBe(false);
  });

  it('uzak tur result\'sız biterse (completed) boşluk başlar, zaman aşımı olmaz', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s, {}, kosu({ tavan: { maxTurns: 8, zamanAsimiDk: 0.01 } }));
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'));
    await s.it(komut('u-1', 'started'), INIT, komut('u-1', 'completed'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
  });

  it('boşlukta sıraya girip düşmeyen komut boşluğu yeniden başlatır, zaman aşımı olmaz', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s, {}, kosu({ tavan: { maxTurns: 8, zamanAsimiDk: 0.01 } }));
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'), komut('u-1', 'cancelled'));
    await s.it(komut('u-2', 'queued'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
  });

  it('boşlukta kabul edilen yerel mesaj koşuyu init gelmeden bitirmez', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'), komut('u-1', 'cancelled'));
    await uyu(25);
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    expect(await durum(kosan, 150)).toBe(SURUYOR);
    await s.it(INIT, asistan('iki'), sonuc('iki'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'iki' });
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'iki']);
  });

  it('kabul edilen yerel mesajın init çerçevesinden önce EOF gelirse koşu eksik sayılır', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('bir'), komut('u-1', 'cancelled'));
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    await s.bitir();
    expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata: 'Claude akışı sonuç mesajı olmadan kapandı.' });
    expect(olaylar.some(o => o.type === 'done')).toBe(false);
  });

  it('boşlukta durdur ve yönlendir: kesilecek tur yok, yönlendirme hemen yeni tur olur', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s, { uzakBostaMs: 150 });
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'), komut('u-1', 'cancelled'));
    expect(await kosan.yumusakKes?.('yeni yön')).toBe(true);
    expect(s.interrupt).not.toHaveBeenCalled();
    expect(kosan.mudahaleMesgul?.()).toBe(false);
    await tik();
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yeni yön']);
    expect(await durum(kosan, 250)).toBe(SURUYOR);
    await s.it(INIT, asistan('yön'), sonuc('yön'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yön' });
  });

  it('uzak turda yönlendirme; completed sonraki turdan sonra gelirse yönlendirme turu yerel sayılır', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s, { uzakBostaMs: 80 });
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'));
    await s.it(komut('u-1', 'started'), INIT, asistan('uzak'));
    const kes = kosan.yumusakKes?.('yeni yön');
    await tik();
    await s.it({
      type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'claude-oturum',
      terminal_reason: 'aborted_streaming', total_cost_usd: 0,
    });
    expect(await kes).toBe(true);
    await s.it(INIT, asistan('yön cevabı'), sonuc('yön cevabı'), komut('u-1', 'completed'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yön cevabı' });
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yeni yön']);
  });

  it('uzak tur result olmadan kapanınca kesme çözülür ve yönlendirme iletilir', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'), sonuc('bir'), komut('u-1', 'started'), INIT);
    expect(await kosan.yumusakKes?.('yeni yön')).toBe(true);
    expect(kosan.mudahaleMesgul?.()).toBe(true);
    await s.it(komut('u-1', 'completed'));
    expect(kosan.mudahaleMesgul?.()).toBe(false);
    expect(s.alinan.map(m => m.message.content)).toEqual(['Görev metni', 'yeni yön']);
    expect(kosan.mesajGonder?.('ek')).toBe('iletildi');
    await s.it(INIT, sonuc('yön cevabı'), INIT, sonuc('ek cevabı'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'ek cevabı' });
    expect(olaylar.filter(o => o.type === 'bilgi' && o.tur === 'kesildi')).toHaveLength(1);
  });

  it('açma yanıtı koşu bittikten sonra gelirse yok sayılır', async () => {
    let coz: (v: unknown) => void = () => undefined;
    const s = akisQuery({ enableRemoteControl: async acik => acik ? new Promise(c => { coz = c; }) : {} });
    const { kosan, olaylar, oturum } = baslat(s);
    await s.it(INIT, asistan('bir'), sonuc('bir'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'bir' });
    coz({ session_url: ADRES });
    await tik();
    expect(oturum).not.toHaveBeenCalled();
    expect(olaylar.some(o => o.type === 'bilgi')).toBe(false);
  });

  it('kapama yanıt vermezse bitiş en çok ~2 sn gecikir', async () => {
    const s = akisQuery({ enableRemoteControl: async acik => acik ? { session_url: ADRES } : new Promise(() => undefined) });
    const { kosan } = baslat(s);
    const bas = performance.now();
    await s.it(INIT, asistan('bir'), sonuc('bir'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam' });
    expect(performance.now() - bas).toBeLessThan(3_000);
  });

  it('yerel tur sürerken başlayan komut tura katlanır: result yerel, done normal', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, asistan('yerel'), komut('u-1', 'queued'), komut('u-1', 'started'), asistan('devam'));
    await s.it(sonuc('yerel iş bitti'), komut('u-1', 'completed'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel iş bitti' });
    expect(olaylar.filter(o => o.type === 'done')).toMatchObject([{ rapor: 'yerel iş bitti' }]);
  });

  it('katlanan komutun terminal çerçevesi süren yerel turu kapatmaz, boşluk kurmaz', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s);
    await s.it(INIT, asistan('yerel'), komut('u-1', 'queued'), komut('u-1', 'started'), komut('u-1', 'completed'));
    expect(await durum(kosan, 150)).toBe(SURUYOR);
    await s.it(asistan('devam'), sonuc('yerel iş bitti'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel iş bitti' });
  });

  it('boşluktan çıkan ara mesaj turu taze zaman aşımı alır', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s, { uzakBostaMs: 5_000 }, kosu({ tavan: { maxTurns: 8, zamanAsimiDk: 0.005 } }));
    await s.it(INIT, komut('u-1', 'queued'));
    await uyu(250);
    await s.it(sonuc('yerel'), komut('u-1', 'cancelled'));
    await uyu(200);
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    await s.it(INIT, asistan('iki başladı'));
    await uyu(120);
    expect(await durum(kosan, 50)).toBe(SURUYOR);
    await kosan.iptal();
  });

  it('result sonrası başıboş user çerçevesi turu açık bırakmaz', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan } = baslat(s, {}, kosu({ tavan: { maxTurns: 8, zamanAsimiDk: 0.01 } }));
    await s.it(INIT, komut('u-1', 'queued'), sonuc('yerel'), komut('u-1', 'cancelled'));
    await s.it({ type: 'user', session_id: 'claude-oturum', isReplay: true, message: { role: 'user', content: 'x' } });
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'yerel' });
  });

  it.each([false, true])('uzak başarı son yerel sonucu değiştirmez (ikinci yerel result: %s)', async ikinci => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, olaylar } = baslat(s);
    await s.it(INIT, komut('u-1', 'queued'));
    expect(kosan.mesajGonder?.('iki')).toBe('iletildi');
    await s.it({
      type: 'assistant', session_id: 'claude-oturum', error: 'rate_limit', message: { content: [{ type: 'text', text: 'limit' }] },
    }, sonuc('x'));
    await s.it(komut('u-1', 'started'), INIT, asistan('uzak'), sonuc('uzak'), komut('u-1', 'completed'));
    if (ikinci) await s.it(INIT, sonuc('iki'));
    await s.bitir();
    if (ikinci) {
      expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'iki' });
      expect(olaylar.filter(o => o.type === 'error')).toHaveLength(0);
    } else {
      const hata = 'limit\nClaude akışı sonuç mesajı olmadan kapandı.';
      expect(await kosan.bitti).toMatchObject({ durum: 'hata', hata });
      expect(olaylar.filter(o => o.type === 'error')).toMatchObject([{ mesaj: hata }]);
      expect(olaylar.some(o => o.type === 'done')).toBe(false);
    }
  });

  it('finans çalışanında (mcpProfili: finans) Remote Control açılmaz ve trafik bayrağı kalır', async () => {
    const s = akisQuery({ enableRemoteControl: rcYaniti() });
    const { kosan, oturum } = baslat(s, { calisanAyari: () => ({ mcpProfili: 'finans' }) });
    await s.it(INIT, asistan('tamam'), sonuc('tamam'));
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam', rapor: 'tamam' });
    expect(s.enableRemoteControl).not.toHaveBeenCalled();
    expect(oturum).not.toHaveBeenCalled();
    expect(s.secenekler()?.env?.[BAYRAK]).toBe('1');
  });
});

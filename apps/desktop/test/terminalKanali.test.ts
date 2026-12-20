// Terminal kanalı: soket yenilenince sahip pencere sessizce yeniden abone olur (Kalem 9 doğrulaması).
import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';
import { KANALLAR } from '../src/ortak/kopru.js';
import { VekilHatasi } from '../src/main/hostVekili.js';
import { TerminalKanali, type TerminalVekiliYuzu } from '../src/main/terminalKanali.js';

const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;
const termId = '11111111-1111-4111-8111-111111111111';
const BAGLI: BaglantiDurumu = { durum: 'bagli', hostVersion: '1', protocolVersion: 1 };
const KOPUK: BaglantiDurumu = { durum: 'kopuk', neden: 'yeniden_baglaniliyor', sonrakiDenemeMs: 0 };

function sahteWc(id: number) {
  const dinleyiciler = new Map<string, ((...args: unknown[]) => void)[]>();
  const ekle = (olay: string, fn: (...args: unknown[]) => void) => {
    dinleyiciler.set(olay, [...(dinleyiciler.get(olay) ?? []), fn]);
  };
  const send = vi.fn();
  const wc = { id, mainFrame: { url: izinli.url }, isDestroyed: () => false, send, once: ekle, on: ekle };
  const tetikle = (olay: string, ...args: unknown[]) => { for (const fn of dinleyiciler.get(olay) ?? []) fn(...args); };
  return { wc: wc as unknown as WebContents, send, tetikle };
}

function sahteVekil(aboneSonucu: () => unknown) {
  let cerceveCb: (c: Record<string, unknown>) => void = () => undefined;
  let durumCb: (d: BaglantiDurumu) => void = () => undefined;
  const vekil: TerminalVekiliYuzu = {
    durum: BAGLI,
    baslat: vi.fn(), kapat: vi.fn(), yenidenBaglan: vi.fn(),
    cagir: vi.fn(async (method: string) => ({ result: method === 'terminal.izle' ? { ok: true } : aboneSonucu(), modRev: 1 })),
    durumDinle: vi.fn((fn) => { durumCb = fn; return () => undefined; }),
    mainCercevesiDinle: vi.fn((fn) => { cerceveCb = fn; return () => undefined; }),
  };
  // Her bağlanmada giden `terminal.izle` ayrı sınanır (terminalIzleme.test.ts); burada abonelik çağrıları sayılır.
  const cagrilar = () => vi.mocked(vekil.cagir).mock.calls.filter(([method]) => method !== 'terminal.izle');
  return { vekil, cagrilar, it: (c: Record<string, unknown>) => cerceveCb(c), durum: (d: BaglantiDurumu) => durumCb(d) };
}

describe('TerminalKanali — soket yenilenmesi', () => {
  it('kopup bağlanınca doğrulanmış sahip son iletilen seq ile yeniden abone olur, akış sürer', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil(() => ({ ok: true, nesil: 1, eksikGecmis: false }));
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    v.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 7, veri: 'YWJj', modRev: 1 });
    expect(ana.send).toHaveBeenCalledTimes(1);

    v.durum(KOPUK);
    v.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 8, veri: 'YWJj', modRev: 1 });
    expect(ana.send).toHaveBeenCalledTimes(1);
    v.durum(BAGLI);
    await vi.waitFor(() => expect(v.cagrilar().at(-1)).toEqual(['terminal.abone', { termId, sonSeq: 7 }]));
    await Promise.resolve();
    v.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 8, veri: 'YWJj', modRev: 1 });
    expect(ana.send).toHaveBeenLastCalledWith(KANALLAR.terminal, expect.objectContaining({ seq: 8 }));
    kanal.kapat();
  });

  it('yeniden yüklenen sayfa eski terminalleri yeniden abonelikle almaz', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil(() => ({ ok: true, nesil: 1, eksikGecmis: false }));
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    v.durum(KOPUK);
    ana.tetikle('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    v.durum(BAGLI);
    await Promise.resolve();
    expect(v.cagrilar()).toHaveLength(1);
    v.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 1, veri: 'YWJj' });
    expect(ana.send).not.toHaveBeenCalled();
    kanal.kapat();
  });

  it.each([
    [{ durum: 'bitti', cikisKodu: 1 }, { durum: 'bitti', cikisKodu: 1 }],
    [{ durum: 'guvenReddi' }, { durum: 'guvenReddi' }],
  ] as const)('host kapanış özeti dönerse sessiz yeniden abonelik pencereye onu bildirir (%j)', async (kapanis, beklenen) => {
    const ana = sahteWc(1);
    let sonuc: unknown = { ok: true, nesil: 2, eksikGecmis: false };
    const v = sahteVekil(() => sonuc);
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    sonuc = { ok: false, nesil: 0, eksikGecmis: false, kapanis };
    v.durum(KOPUK);
    v.durum(BAGLI);
    await vi.waitFor(() => expect(ana.send).toHaveBeenCalledWith(KANALLAR.terminal, { tur: 'terminal.durum', termId, nesil: 2, ...beklenen, modRev: 1 }));
    expect(ana.send).toHaveBeenCalledTimes(1);
    kanal.kapat();
  });

  it('host terminali tanımıyorsa pencereye kesildi bildirilir; doğrulanmamış abonelik geri alınmaz', async () => {
    const ana = sahteWc(1);
    let sonuc: unknown = { ok: true, nesil: 1, eksikGecmis: false };
    const v = sahteVekil(() => sonuc);
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    sonuc = { ok: false, nesil: 0, eksikGecmis: false };
    v.durum(KOPUK);
    v.durum(BAGLI);
    await vi.waitFor(() => expect(ana.send).toHaveBeenCalledWith(KANALLAR.terminal, { tur: 'terminal.durum', termId, nesil: 1, durum: 'kesildi', modRev: 1 }));
    // Terminal yok sayılan abonelik ikinci yenilemede tekrar denenmez.
    v.durum(KOPUK);
    v.durum(BAGLI);
    await Promise.resolve();
    expect(v.cagrilar()).toHaveLength(2);
    kanal.kapat();
  });
  it('kayıt modunda host kayit_modu dönerse sessiz yeniden abonelik pencereye durum çerçevesi üretmez', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil(() => ({ ok: true, nesil: 1, eksikGecmis: false }));
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    vi.mocked(v.vekil.cagir).mockImplementation(async (method: string) => {
      if (method === 'terminal.abone') throw new VekilHatasi('kayit_modu', 'Kayıt modunda terminal kapalı', 2);
      return { result: { ok: true }, modRev: 2 };
    });
    v.durum(KOPUK);
    v.durum(BAGLI);
    await vi.waitFor(() => expect(v.cagrilar()).toHaveLength(2));
    await new Promise((coz) => { setTimeout(coz, 0); });
    expect(ana.send).not.toHaveBeenCalled();
    kanal.kapat();
  });

  it('otomatik yeniden abonelik sırasında soket yine koparsa sonraki bağlanmada tekrar denenir', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil(() => ({ ok: true, nesil: 1, eksikGecmis: false }));
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    vi.mocked(v.vekil.cagir).mockRejectedValueOnce(new Error('koptu'));
    v.durum(KOPUK);
    v.durum(BAGLI);
    v.durum(KOPUK);
    v.durum(BAGLI);
    await vi.waitFor(() => expect(v.cagrilar()).toHaveLength(3));
    expect(v.cagrilar().at(-1)).toEqual(['terminal.abone', { termId, sonSeq: 0 }]);
    kanal.kapat();
  });
});

describe('TerminalKanali — IPC sınırı', () => {
  it('main yeni modRev gördüğünde bekleyen eski geçmiş yanıtını içeriksiz hataya çevirir', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil(() => undefined);
    const bekleyen = Promise.withResolvers<Awaited<ReturnType<TerminalVekiliYuzu['cagir']>>>();
    vi.mocked(v.vekil.cagir).mockReturnValueOnce(bekleyen.promise);
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    const yanit = kanal.cagir(ana.wc, 'terminal.disGecmis', {});
    kanal.modRevGoruldu(2);
    bekleyen.resolve({ modRev: 1, result: { oturumlar: [{ baslik: 'Özel geçmiş' }] } });
    expect(await yanit).toEqual({ ok: false, hata: { kod: 'yanit_bayat', mesaj: 'Kayıt modu değişti' } });
    kanal.kapat();
  });

  it.each([false, true])('bırakma sahipliği ve otomatik aboneliği siler (kopuk: %s)', async (kopuk) => {
    const ana = sahteWc(1);
    const baska = sahteWc(2);
    let hedef = ana.wc;
    const v = sahteVekil(() => ({ ok: true, nesil: 1, eksikGecmis: false }));
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => hedef, izinli });
    v.durum(BAGLI);
    await kanal.cagir(ana.wc, 'terminal.abone', { termId });
    if (kopuk) {
      Object.assign(v.vekil, { durum: KOPUK });
      v.durum(KOPUK);
    }
    hedef = baska.wc;
    expect(await kanal.cagir(baska.wc, 'terminal.birak', { termId })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    hedef = ana.wc;
    expect(await kanal.cagir(ana.wc, 'terminal.birak', { termId })).toMatchObject({ ok: true });
    v.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 1, veri: 'YWJj' });
    expect(ana.send).not.toHaveBeenCalled();
    v.durum(KOPUK);
    v.durum(BAGLI);
    expect(v.cagrilar()).toEqual(kopuk ? [['terminal.abone', { termId }]] : [
      ['terminal.abone', { termId }], ['terminal.birak', { termId }],
    ]);
    kanal.kapat();
  });

  it('bekleyen abonelik bırakılırsa geç gelen yanıt sahipliği geri getirmez', async () => {
    const ana = sahteWc(1);
    const v = sahteVekil(() => ({ ok: true }));
    const bekleyen = Promise.withResolvers<Awaited<ReturnType<TerminalVekiliYuzu['cagir']>>>();
    vi.mocked(v.vekil.cagir).mockReturnValueOnce(bekleyen.promise);
    const kanal = new TerminalKanali({ vekili: v.vekil, hedef: () => ana.wc, izinli });
    const abone = kanal.cagir(ana.wc, 'terminal.abone', { termId });
    await kanal.cagir(ana.wc, 'terminal.birak', { termId });
    bekleyen.resolve({ modRev: 1, result: { ok: true, nesil: 1, eksikGecmis: false } });
    await abone;
    v.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 1, veri: 'YWJj' });
    expect(ana.send).not.toHaveBeenCalled();
    expect(await kanal.cagir(ana.wc, 'terminal.onay', { termId, seq: 1 })).toMatchObject({ ok: false });
    kanal.kapat();
  });
});

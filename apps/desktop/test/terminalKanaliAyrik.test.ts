// Terminal kanalı iki pencereyle: ayrık pencere sahipliği, çerçeve dağıtımı ve soket koparmayan kapanış.
import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
import { KANALLAR, type BaglantiDurumu } from '../src/ortak/kopru.js';
import { TerminalKanali, type TerminalVekiliYuzu } from '../src/main/terminalKanali.js';

const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;
const t1 = '11111111-1111-4111-8111-111111111111';
const t2 = '22222222-2222-4222-8222-222222222222';
const BAGLI: BaglantiDurumu = { durum: 'bagli', hostVersion: '1', protocolVersion: 1 };

function sahteWc(id: number) {
  const dinleyiciler = new Map<string, ((...args: unknown[]) => void)[]>();
  const ekle = (olay: string, fn: (...args: unknown[]) => void) => {
    dinleyiciler.set(olay, [...(dinleyiciler.get(olay) ?? []), fn]);
  };
  let yok = false;
  const send = vi.fn();
  const wc = { id, mainFrame: { url: izinli.url }, isDestroyed: () => yok, send, once: ekle, on: ekle };
  const tetikle = (olay: string, ...args: unknown[]) => { for (const fn of dinleyiciler.get(olay) ?? []) fn(...args); };
  const yokEt = () => { yok = true; tetikle('destroyed'); };
  return { wc: wc as unknown as WebContents, send, tetikle, yokEt };
}

function kur() {
  let cerceveCb: (c: Record<string, unknown>) => void = () => undefined;
  let durumCb: (d: BaglantiDurumu) => void = () => undefined;
  const vekil: TerminalVekiliYuzu = {
    durum: BAGLI,
    baslat: vi.fn(), kapat: vi.fn(), yenidenBaglan: vi.fn(),
    cagir: vi.fn(async () => ({ result: { ok: true, nesil: 1, eksikGecmis: false }, modRev: 1 })),
    durumDinle: vi.fn((fn) => { durumCb = fn; return () => undefined; }),
    mainCercevesiDinle: vi.fn((fn) => { cerceveCb = fn; return () => undefined; }),
  };
  const ana = sahteWc(1);
  const trm = sahteWc(2);
  const durum = { ayrik: trm.wc as WebContents | null };
  const kanal = new TerminalKanali({ vekili: vekil, hedef: () => ana.wc, terminalHedef: () => durum.ayrik, izinli });
  durumCb(BAGLI);
  const cagrilar = (m: string) => vi.mocked(vekil.cagir).mock.calls.filter(([method]) => method === m);
  return {
    vekil, ana, trm, durum, kanal, cagrilar,
    it: (c: Record<string, unknown>) => cerceveCb(c), durumIt: (d: BaglantiDurumu) => durumCb(d),
  };
}

describe('TerminalKanali — ayrık pencere', () => {
  it('sahiplik ayrığa geçince ana pencerenin geç gelen onay/birak çağrısı yetkisiz ve host’a gitmez', async () => {
    const k = kur();
    await k.kanal.cagir(k.ana.wc, 'terminal.abone', { termId: t1 });
    expect(await k.kanal.cagir(k.trm.wc, 'terminal.abone', { termId: t1 })).toMatchObject({ ok: true });
    expect(await k.kanal.cagir(k.ana.wc, 'terminal.onay', { termId: t1, seq: 1 })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await k.kanal.cagir(k.ana.wc, 'terminal.birak', { termId: t1 })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(k.cagrilar('terminal.onay')).toHaveLength(0);
    expect(k.cagrilar('terminal.birak')).toHaveLength(0);
    expect(await k.kanal.cagir(k.trm.wc, 'terminal.onay', { termId: t1, seq: 1 })).toMatchObject({ ok: true });
    k.kanal.kapat();
  });

  it('ayrığın veri çerçevesi ana pencereye gitmez; durum, sahne ve sahipsiz durum ikisine gider', async () => {
    const k = kur();
    await k.kanal.cagir(k.trm.wc, 'terminal.abone', { termId: t1 });
    const veri = { tur: 'terminal.veri', termId: t1, nesil: 1, seq: 1, veri: 'YWJj', modRev: 1 };
    const durum = { tur: 'terminal.durum', termId: t1, nesil: 1, durum: 'bitti', cikisKodu: 0, modRev: 1 };
    const sahne = { tur: 'terminal.sahne', termId: t2, olay: { olay: 'SessionStart', sessionId: t2 } };
    const sahipsiz = { tur: 'terminal.durum', termId: t2, nesil: 1, durum: 'kesildi', modRev: 1 };
    k.it(veri);
    expect(k.trm.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminal, veri);
    expect(k.ana.send).not.toHaveBeenCalled();
    for (const c of [durum, sahne, sahipsiz]) {
      k.it(c);
      expect(k.trm.send).toHaveBeenLastCalledWith(KANALLAR.terminal, c);
      expect(k.ana.send).toHaveBeenLastCalledWith(KANALLAR.terminal, c);
    }
    // Ayrık pencere kapanınca çerçeve almaz.
    k.durum.ayrik = null;
    k.it(sahne);
    expect(k.trm.send).toHaveBeenCalledTimes(4);
    k.kanal.kapat();
  });

  it('ayrık pencere kapanınca soket kopmaz: yalnız onun abonelikleri bırakılır, ana pencerenin akışı sürer', async () => {
    const k = kur();
    await k.kanal.cagir(k.ana.wc, 'terminal.abone', { termId: t1 });
    await k.kanal.cagir(k.trm.wc, 'terminal.abone', { termId: t2 });
    k.trm.yokEt();
    k.durum.ayrik = null;
    expect(k.vekil.yenidenBaglan).not.toHaveBeenCalled();
    expect(k.cagrilar('terminal.birak')).toEqual([['terminal.birak', { termId: t2 }]]);
    const veri = { tur: 'terminal.veri', termId: t1, nesil: 1, seq: 1, veri: 'YWJj', modRev: 1 };
    k.it(veri);
    expect(k.ana.send).toHaveBeenLastCalledWith(KANALLAR.terminal, veri);
    k.it({ tur: 'terminal.veri', termId: t2, nesil: 1, seq: 1, veri: 'YWJj', modRev: 1 });
    expect(k.ana.send).toHaveBeenCalledTimes(1);
    k.kanal.kapat();
  });

  it('soket yenilenince ayrığın terminali için üretilen kapanış durumu ana pencereye de yansır', async () => {
    const k = kur();
    await k.kanal.cagir(k.trm.wc, 'terminal.abone', { termId: t1 });
    vi.mocked(k.vekil.cagir).mockImplementation(async (method: string) => ({
      result: method === 'terminal.abone' ? { ok: false, nesil: 0, eksikGecmis: false } : { ok: true }, modRev: 1,
    }));
    k.durumIt({ durum: 'kopuk', neden: 'yeniden_baglaniliyor', sonrakiDenemeMs: 0 });
    k.durumIt(BAGLI);
    const beklenen = { tur: 'terminal.durum', termId: t1, nesil: 1, durum: 'kesildi', modRev: 1 };
    await vi.waitFor(() => expect(k.trm.send).toHaveBeenCalledWith(KANALLAR.terminal, beklenen));
    expect(k.ana.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminal, beklenen);
    k.kanal.kapat();
  });

  it('ayrık pencere yenilenirken uçuştaki abonelik yetkisiz döner ve soket koparılmadan bırakılır', async () => {
    const k = kur();
    let coz: (v: { result: unknown; modRev: number }) => void = () => undefined;
    vi.mocked(k.vekil.cagir).mockImplementationOnce(() => new Promise((r) => { coz = r; }));
    const bekleyen = k.kanal.cagir(k.trm.wc, 'terminal.abone', { termId: t2 });
    k.trm.tetikle('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    coz({ result: { ok: true, nesil: 1, eksikGecmis: false }, modRev: 1 });
    expect(await bekleyen).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(k.vekil.yenidenBaglan).not.toHaveBeenCalled();
    expect(k.cagrilar('terminal.birak')).toEqual([['terminal.birak', { termId: t2 }]]);
    k.it({ tur: 'terminal.veri', termId: t2, nesil: 1, seq: 1, veri: 'YWJj', modRev: 1 });
    expect(k.trm.send).not.toHaveBeenCalled();
    k.kanal.kapat();
  });
});

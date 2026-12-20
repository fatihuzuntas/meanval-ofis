// Köprünün ayrık terminal penceresi yetkisi: dar cagir listesi, açık/kapalı kanallar, iki pencereye itme.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { KANALLAR, type BaglantiDurumu } from '../src/ortak/kopru.js';
import type { HostVekili } from '../src/main/hostVekili.js';
import { TerminalKanali, type TerminalVekiliYuzu } from '../src/main/terminalKanali.js';

type Isleyici = (olay: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const isleyiciler = new Map<string, Isleyici>();
const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn(() => Promise.resolve()) }));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (kanal: string, fn: Isleyici) => { isleyiciler.set(kanal, fn); },
    removeHandler: (kanal: string) => { isleyiciler.delete(kanal); },
  },
  shell: { openExternal },
}));

const { kopruKur } = await import('../src/main/kopru.js');

const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;
const termId = '11111111-1111-4111-8111-111111111111';
const BAGLI: BaglantiDurumu = { durum: 'bagli', hostVersion: '1', protocolVersion: 1 };

function sahteWc(id: number) {
  const mainFrame = { url: izinli.url };
  const send = vi.fn();
  const wc = { id, mainFrame, send, isDestroyed: () => false, once: vi.fn(), on: vi.fn() };
  return { wc: wc as unknown as WebContents, mainFrame, send };
}

const olay = (w: { wc: WebContents; mainFrame: { url: string } }) =>
  ({ sender: w.wc, senderFrame: w.mainFrame }) as unknown as IpcMainInvokeEvent;

function sahteAnaVekil() {
  let durumCb: ((d: BaglantiDurumu) => void) | null = null;
  const vekili = {
    durum: BAGLI,
    cagir: vi.fn().mockResolvedValue({ result: { ok: true }, modRev: 1 }),
    abone: vi.fn<(after: number, cb: (kayit: unknown, modRev: number) => void) => () => void>(() => () => undefined),
    yenidenBaglan: vi.fn(),
    durumDinle: vi.fn((fn: (d: BaglantiDurumu) => void) => { durumCb = fn; return () => undefined; }),
  };
  return { vekili: vekili as unknown as HostVekili, ham: vekili, it: (d: BaglantiDurumu) => durumCb?.(d) };
}

function sahteTerminalVekili(): TerminalVekiliYuzu {
  return {
    durum: BAGLI,
    baslat: vi.fn(), kapat: vi.fn(), yenidenBaglan: vi.fn(),
    cagir: vi.fn().mockResolvedValue({ result: { ok: true, nesil: 1, eksikGecmis: false }, modRev: 1 }),
    durumDinle: vi.fn(() => () => undefined),
    mainCercevesiDinle: vi.fn(() => () => undefined),
  };
}

describe('kopruKur — ayrık terminal penceresi', () => {
  beforeEach(() => {
    isleyiciler.clear();
    openExternal.mockClear();
  });

  it('ayrık pencere terminal.* ve dar listeyi çağırır; gorev.liste ve ana pencere kanalları yetkisiz', async () => {
    const ana = sahteWc(1);
    const trm = sahteWc(2);
    let ayrik: WebContents | null = trm.wc;
    const v = sahteAnaVekil();
    const tv = sahteTerminalVekili();
    const terminalKanali = new TerminalKanali({ vekili: tv, hedef: () => ana.wc, terminalHedef: () => ayrik, izinli });
    const hostSurum = { durum: { durum: 'guncel' as const }, dinle: vi.fn(() => () => undefined), yenidenBaslat: vi.fn() };
    const birak = kopruKur({
      vekili: v.vekili, izinli, hedef: () => ana.wc, terminalHedef: () => ayrik, terminalKanali, hostSurum,
      tamEkran: () => false,
    });
    const cagir = isleyiciler.get(KANALLAR.cagir)!;
    const yetkisiz = { ok: false, hata: { kod: 'yetkisiz' } };

    expect(await cagir(olay(trm), 'gorev.liste', {})).toMatchObject(yetkisiz);
    expect(v.ham.cagir).not.toHaveBeenCalled();
    expect(await cagir(olay(trm), 'ofis.durum', {})).toMatchObject({ ok: true });
    expect(v.ham.cagir).toHaveBeenLastCalledWith('ofis.durum', {});
    expect(await cagir(olay(trm), 'terminal.abone', { termId })).toMatchObject({ ok: true });
    expect(tv.cagir).toHaveBeenLastCalledWith('terminal.abone', { termId });
    // Ana pencerenin yolu değişmez.
    expect(await cagir(olay(ana), 'gorev.liste', {})).toMatchObject({ ok: true });

    expect(await isleyiciler.get(KANALLAR.hostYenidenBaslat)!(olay(trm), true)).toMatchObject({ ok: false, kod: 'yetkisiz' });
    expect(hostSurum.yenidenBaslat).not.toHaveBeenCalled();
    expect(await isleyiciler.get(KANALLAR.googleGirisAc)!(olay(trm), 'https://accounts.google.com/o')).toMatchObject(yetkisiz);
    expect(await isleyiciler.get(KANALLAR.uzaktanAc)!(olay(trm), 'k1')).toMatchObject(yetkisiz);
    expect(await isleyiciler.get(KANALLAR.projeBaglantiAc)!(olay(trm), 'p', 'canli')).toMatchObject(yetkisiz);
    expect(await isleyiciler.get(KANALLAR.hostSurumuSor)!(olay(trm))).toBeNull();
    expect(await isleyiciler.get(KANALLAR.pencereDurumuSor)!(olay(trm))).toBeNull();
    expect(openExternal).not.toHaveBeenCalled();

    // Açık kanallar: olay aboneliği (kayıt modu), bağlantı, terminal dış bağlantıları.
    expect(await isleyiciler.get(KANALLAR.abone)!(olay(trm), 'a1', 0)).toEqual({ ok: true });
    expect(await isleyiciler.get(KANALLAR.abone)!(olay(ana), 'b1', 0)).toEqual({ ok: true });
    expect(v.ham.abone).toHaveBeenCalledTimes(2);
    // Ayrık pencere olay içeriği almaz, yalnız modRev; ana pencere olayın kendisini alır.
    const kayit = { id: 9, tur: 'gorev.olustu', gizli: 'görev başlığı' };
    v.ham.abone.mock.calls[0]![1](kayit, 7);
    v.ham.abone.mock.calls[1]![1](kayit, 7);
    expect(trm.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.olay, 'a1', null, 7);
    expect(ana.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.olay, 'b1', kayit, 7);
    expect(await isleyiciler.get(KANALLAR.aboneIptal)!(olay(trm), 'a1')).toEqual({ ok: true });
    expect(await isleyiciler.get(KANALLAR.baglantiSor)!(olay(trm))).toEqual(BAGLI);
    await isleyiciler.get(KANALLAR.yenidenBaglan)!(olay(trm));
    expect(v.ham.yenidenBaglan).toHaveBeenCalledTimes(1);
    expect(await isleyiciler.get(KANALLAR.terminalBaglantiAc)!(olay(trm), 'https://ornek.com/')).toEqual({ ok: true });
    expect(await isleyiciler.get(KANALLAR.terminalUzaktanAc)!(olay(trm))).toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledTimes(2);

    // Bağlantı durumu iki pencereye itilir; ayrık pencere kapanınca yalnız ana.
    v.it(BAGLI);
    expect(ana.send).toHaveBeenLastCalledWith(KANALLAR.baglanti, BAGLI);
    expect(trm.send).toHaveBeenLastCalledWith(KANALLAR.baglanti, BAGLI);
    ayrik = null;
    expect(await cagir(olay(trm), 'ofis.durum', {})).toMatchObject(yetkisiz);
    expect(await isleyiciler.get(KANALLAR.abone)!(olay(trm), 'a2', 0)).toMatchObject(yetkisiz);
    birak(); terminalKanali.kapat();
  });
});

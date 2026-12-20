// Ayrık terminal penceresi yöneticisi ve köprüsü: tek örnek, rol denetimi, kapanışta ana pencereye bildirim.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { KANALLAR } from '../src/ortak/kopru.js';

type Isleyici = (olay: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const isleyiciler = new Map<string, Isleyici>();

vi.mock('electron', () => ({
  ipcMain: {
    handle: (kanal: string, fn: Isleyici) => { isleyiciler.set(kanal, fn); },
    removeHandler: (kanal: string) => { isleyiciler.delete(kanal); },
  },
}));

const { TerminalPenceresiYoneticisi, terminalPenceresiKopruKur } = await import('../src/main/terminalPenceresi.js');

const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;
const termId = '11111111-1111-4111-8111-111111111111';

function sahteWc() {
  const mainFrame = { url: izinli.url };
  const send = vi.fn();
  const gezinme: ((a: { isMainFrame: boolean; isSameDocument: boolean }) => void)[] = [];
  const on = vi.fn((_olay: string, fn: (a: { isMainFrame: boolean; isSameDocument: boolean }) => void) => { gezinme.push(fn); });
  const wc = { mainFrame, send, on, isDestroyed: () => false } as unknown as WebContents;
  const yenile = () => { for (const fn of gezinme) fn({ isMainFrame: true, isSameDocument: false }); };
  return { wc, mainFrame, send, yenile };
}

function sahtePencere() {
  const w = sahteWc();
  let kapandiCb: (() => void) | null = null;
  let yok = false;
  const p = {
    webContents: w.wc,
    isDestroyed: () => yok,
    isMinimized: vi.fn(() => true),
    restore: vi.fn(), show: vi.fn(), focus: vi.fn(),
    close: vi.fn(() => { yok = true; kapandiCb?.(); }),
    once: vi.fn((_olay: 'closed', fn: () => void) => { kapandiCb = fn; }),
  };
  return { p, w };
}

const olay = (w: { wc: WebContents; mainFrame: { url: string } }) =>
  ({ sender: w.wc, senderFrame: w.mainFrame }) as unknown as IpcMainInvokeEvent;

describe('TerminalPenceresiYoneticisi', () => {
  it('ac() iki kez tek pencere açar, ikincide öne getirir; kapanınca ayrik false bildirilir', () => {
    const s = sahtePencere();
    const fabrika = vi.fn(() => s.p);
    const y = new TerminalPenceresiYoneticisi(fabrika);
    const durumlar: boolean[] = [];
    y.dinle((a) => durumlar.push(a));
    expect(y.ayrik).toBe(false);
    expect(y.wc()).toBeNull();
    y.ac();
    y.ac();
    expect(fabrika).toHaveBeenCalledTimes(1);
    expect(s.p.restore).toHaveBeenCalledTimes(1);
    expect(s.p.focus).toHaveBeenCalledTimes(1);
    expect(y.ayrik).toBe(true);
    expect(y.wc()).toBe(s.w.wc);
    y.secimAl();
    expect(y.goster(termId)).toBe(true);
    expect(s.w.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminalSec, termId);
    y.kapat();
    expect(y.ayrik).toBe(false);
    expect(y.wc()).toBeNull();
    expect(y.goster()).toBe(false);
    expect(durumlar).toEqual([true, false]);
  });

  it('renderer dinleyicisi kurulmadan gelen seçim bekler, Sor ile bir kez verilir; yenilenince yine bekler', () => {
    const s = sahtePencere();
    const y = new TerminalPenceresiYoneticisi(() => s.p);
    const t2 = '22222222-2222-4222-8222-222222222222';
    y.ac();
    expect(y.goster(t2)).toBe(true);
    expect(y.goster(termId)).toBe(true);
    expect(s.w.send).not.toHaveBeenCalled();
    expect(y.secimAl()).toBe(termId);
    expect(y.secimAl()).toBeNull();
    y.goster(t2);
    expect(s.w.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminalSec, t2);
    s.w.yenile();
    y.goster(termId);
    expect(s.w.send).toHaveBeenCalledTimes(1);
    expect(y.secimAl()).toBe(termId);
  });
});

describe('terminalPenceresiKopruKur', () => {
  beforeEach(() => isleyiciler.clear());

  it('ayir/goster yalnız ana, birlestir yalnız ayrık; Sor yalnız ana; durum ana pencereye itilir', async () => {
    const ana = sahteWc();
    const s = sahtePencere();
    const yabanci = sahteWc();
    const y = new TerminalPenceresiYoneticisi(() => s.p);
    const birak = terminalPenceresiKopruKur({ yonetici: y, izinli, hedef: () => ana.wc });
    const islem = isleyiciler.get(KANALLAR.terminalPenceresi)!;
    const sor = isleyiciler.get(KANALLAR.terminalPenceresiSor)!;

    expect(await islem(olay(yabanci), 'ayir')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await islem(olay(ana), 'goster')).toMatchObject({ ok: false, hata: { kod: 'pencere_yok' } });
    expect(await islem(olay(ana), 'birlestir')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await sor(olay(ana))).toEqual({ ayrik: false });

    expect(await islem(olay(ana), 'ayir')).toEqual({ ok: true });
    expect(ana.send).toHaveBeenLastCalledWith(KANALLAR.terminalPenceresiDurumu, { ayrik: true });
    expect(await sor(olay(ana))).toEqual({ ayrik: true });
    expect(await sor(olay(s.w))).toBeNull();
    // Ayrık pencere kendini çoğaltamaz ve ana pencereyi yönetemez.
    expect(await islem(olay(s.w), 'ayir')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await islem(olay(s.w), 'goster', termId)).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await islem(olay(ana), 'goster', 'kotu')).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    expect(await islem(olay(ana), 'kapat')).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    expect(await islem(olay(ana), 'goster', termId)).toEqual({ ok: true });
    // Ayrık renderer henüz dinlemiyor: seçim bekler, yalnız ayrık pencerenin Sor'u alır.
    const secSor = isleyiciler.get(KANALLAR.terminalSecSor)!;
    expect(s.w.send).not.toHaveBeenCalled();
    expect(await secSor(olay(ana))).toBeNull();
    expect(await secSor(olay(s.w))).toBe(termId);
    expect(await islem(olay(ana), 'goster', termId)).toEqual({ ok: true });
    expect(s.w.send).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminalSec, termId);

    expect(await islem(olay(s.w), 'birlestir')).toEqual({ ok: true });
    expect(s.p.close).toHaveBeenCalledTimes(1);
    expect(ana.send).toHaveBeenLastCalledWith(KANALLAR.terminalPenceresiDurumu, { ayrik: false });

    birak();
    expect(isleyiciler.size).toBe(0);
  });
});

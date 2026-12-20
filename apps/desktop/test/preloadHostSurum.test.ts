// Tur 4 bulgu 1: preload host sürüm köprüsü — ilk durum sorulur, itilen durum iletilir, `zorla` doğrulanır.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KANALLAR, type HostSurumDurumu, type OfisKoprusu } from '../src/ortak/kopru.js';
import { PRELOAD_KAYNAK_ONEKI } from '../src/preload/dogrulama.js';

const exposeInMainWorld = vi.fn();
const invoke = vi.fn();
const dinleyiciler = new Map<string, (...args: unknown[]) => void>();
const on = vi.fn((kanal: string, fn: (...args: unknown[]) => void) => {
  dinleyiciler.set(kanal, fn);
});

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld },
  ipcRenderer: { invoke, on },
}));

const eskiArgv = process.argv;

afterEach(() => {
  process.argv = eskiArgv;
  delete (globalThis as { window?: unknown }).window;
});

describe('preload — host sürüm', () => {
  it('hostSurumu ve hostYenidenBaslat main kanallarına bağlanır', async () => {
    const pencere: { top?: unknown; location: { href: string } } = { location: { href: 'http://127.0.0.1:5173/' } };
    pencere.top = pencere;
    Object.defineProperty(globalThis, 'window', { value: pencere, configurable: true, writable: true });
    process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}koken:http://127.0.0.1:5173/`];
    await import('../src/preload/index.js');
    const kopru = exposeInMainWorld.mock.calls[0]?.[1] as OfisKoprusu;

    invoke.mockResolvedValueOnce({ durum: 'eski', etkinKosu: 1 });
    const alinan: HostSurumDurumu[] = [];
    const birak = kopru.hostSurumu?.((d) => alinan.push(d));
    await vi.waitFor(() => expect(alinan).toEqual([{ durum: 'eski', etkinKosu: 1 }]));
    expect(invoke).toHaveBeenCalledWith(KANALLAR.hostSurumuSor);
    dinleyiciler.get(KANALLAR.hostSurumu)?.({}, { durum: 'guncel' });
    expect(alinan.at(-1)).toEqual({ durum: 'guncel' });
    birak?.();
    dinleyiciler.get(KANALLAR.hostSurumu)?.({}, { durum: 'yeniden_baslatiliyor' });
    expect(alinan).toHaveLength(2);

    invoke.mockClear();
    const yanlis = kopru.hostYenidenBaslat as unknown as (z: unknown) => Promise<unknown>;
    expect(await yanlis('evet')).toMatchObject({ ok: false, kod: 'gecersiz_istek' });
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ ok: true });
    expect(await kopru.hostYenidenBaslat?.(true)).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(KANALLAR.hostYenidenBaslat, true);
  });
});

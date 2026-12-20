// Preload pencere durumu köprüsü: platform açılır, ilk tam ekran durumu sorulur, itilen durum doğrulanıp iletilir.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KANALLAR, type OfisKoprusu, type PencereDurumu } from '../src/ortak/kopru.js';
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

describe('preload — pencere durumu', () => {
  it('platform verilir; pencereDurumu ilk durumu sorar, geçersiz itmeyi atar, bırakınca susar', async () => {
    const pencere: { top?: unknown; location: { href: string } } = { location: { href: 'http://127.0.0.1:5173/' } };
    pencere.top = pencere;
    Object.defineProperty(globalThis, 'window', { value: pencere, configurable: true, writable: true });
    process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}koken:http://127.0.0.1:5173/`];
    await import('../src/preload/index.js');
    const kopru = exposeInMainWorld.mock.calls[0]?.[1] as OfisKoprusu;
    expect(kopru.platform).toBe(process.platform);

    invoke.mockResolvedValueOnce({ tamEkran: true });
    const alinan: PencereDurumu[] = [];
    const birak = kopru.pencereDurumu?.((d) => alinan.push(d));
    await vi.waitFor(() => expect(alinan).toEqual([{ tamEkran: true }]));
    expect(invoke).toHaveBeenCalledWith(KANALLAR.pencereDurumuSor);

    const it = dinleyiciler.get(KANALLAR.pencereDurumu);
    it?.({}, { tamEkran: 'evet' });
    it?.({}, null);
    expect(alinan).toHaveLength(1);
    it?.({}, { tamEkran: false, fazla: 1 });
    expect(alinan.at(-1)).toEqual({ tamEkran: false });
    birak?.();
    it?.({}, { tamEkran: true });
    expect(alinan).toHaveLength(2);

    expect(() => kopru.pencereDurumu?.('x' as unknown as () => void)).toThrow(TypeError);
  });
});

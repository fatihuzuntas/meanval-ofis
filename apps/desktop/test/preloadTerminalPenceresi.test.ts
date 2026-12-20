// Preload ayrık terminal penceresi köprüsü: pencere türü argv'den, eylem/kimlik süzülür, itmeler doğrulanır.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KANALLAR, type OfisKoprusu, type TerminalPenceresiDurumu } from '../src/ortak/kopru.js';
import { PENCERE_TURU_ONEKI, PRELOAD_KAYNAK_ONEKI } from '../src/preload/dogrulama.js';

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
const termId = '11111111-1111-4111-8111-111111111111';

async function kopruYukle(ekArgv: string[]): Promise<OfisKoprusu> {
  const pencere: { top?: unknown; location: { href: string } } = { location: { href: 'http://127.0.0.1:5173/' } };
  pencere.top = pencere;
  Object.defineProperty(globalThis, 'window', { value: pencere, configurable: true, writable: true });
  process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}koken:http://127.0.0.1:5173/`, ...ekArgv];
  vi.resetModules();
  await import('../src/preload/index.js');
  return exposeInMainWorld.mock.calls.at(-1)?.[1] as OfisKoprusu;
}

beforeEach(() => {
  exposeInMainWorld.mockClear();
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dinleyiciler.clear();
});

afterEach(() => {
  process.argv = eskiArgv;
  delete (globalThis as { window?: unknown }).window;
});

describe('preload — ayrık terminal penceresi', () => {
  it('pencere türü argv’den okunur; yoksa ana', async () => {
    expect((await kopruYukle([])).pencereTuru).toBe('ana');
    expect((await kopruYukle([`${PENCERE_TURU_ONEKI}terminal`])).pencereTuru).toBe('terminal');
    expect((await kopruYukle([`${PENCERE_TURU_ONEKI}baska`])).pencereTuru).toBe('ana');
  });

  it('terminalPenceresi eylemi ve termId biçimini süzer, geçerliyi iletir', async () => {
    const kopru = await kopruYukle([]);
    invoke.mockResolvedValue({ ok: true });
    expect(await kopru.terminalPenceresi?.('ayir')).toEqual({ ok: true });
    expect(invoke).toHaveBeenLastCalledWith(KANALLAR.terminalPenceresi, 'ayir');
    expect(await kopru.terminalPenceresi?.('goster', termId)).toEqual({ ok: true });
    expect(invoke).toHaveBeenLastCalledWith(KANALLAR.terminalPenceresi, 'goster', termId);
    invoke.mockClear();
    expect(await kopru.terminalPenceresi?.('kapat' as 'ayir')).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    expect(await kopru.terminalPenceresi?.('goster', '../x')).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('terminalPenceresiDurumu ilk durumu sorar, geçersiz itmeyi atar, bırakınca susar', async () => {
    const kopru = await kopruYukle([]);
    invoke.mockResolvedValueOnce({ ayrik: true });
    const alinan: TerminalPenceresiDurumu[] = [];
    const birak = kopru.terminalPenceresiDurumu?.((d) => alinan.push(d));
    await vi.waitFor(() => expect(alinan).toEqual([{ ayrik: true }]));
    expect(invoke).toHaveBeenCalledWith(KANALLAR.terminalPenceresiSor);
    const it = dinleyiciler.get(KANALLAR.terminalPenceresiDurumu);
    it?.({}, { ayrik: 'evet' });
    it?.({}, null);
    expect(alinan).toHaveLength(1);
    it?.({}, { ayrik: false, fazla: 1 });
    expect(alinan.at(-1)).toEqual({ ayrik: false });
    birak?.();
    it?.({}, { ayrik: true });
    expect(alinan).toHaveLength(2);
    expect(() => kopru.terminalPenceresiDurumu?.('x' as unknown as () => void)).toThrow(TypeError);
  });

  it('ayrık pencere Sor’a null alırsa dinleyici çağrılmaz', async () => {
    const kopru = await kopruYukle([`${PENCERE_TURU_ONEKI}terminal`]);
    invoke.mockResolvedValueOnce(null);
    const cb = vi.fn();
    kopru.terminalPenceresiDurumu?.(cb);
    await new Promise((coz) => { setTimeout(coz, 0); });
    expect(cb).not.toHaveBeenCalled();
  });

  it('terminalSecDinle bekleyen seçimi bir kez çeker; yalnız uuid biçimli kimliği iletir', async () => {
    const kopru = await kopruYukle([`${PENCERE_TURU_ONEKI}terminal`]);
    const alinan: string[] = [];
    invoke.mockResolvedValueOnce('kotu');
    kopru.terminalSecDinle?.((t) => alinan.push(t))?.();
    invoke.mockResolvedValueOnce(termId);
    const birak = kopru.terminalSecDinle?.((t) => alinan.push(t));
    await vi.waitFor(() => expect(alinan).toEqual([termId]));
    expect(invoke).toHaveBeenCalledWith(KANALLAR.terminalSecSor);
    alinan.length = 0;
    const it = dinleyiciler.get(KANALLAR.terminalSec);
    it?.({}, 'kotu');
    it?.({}, { termId });
    it?.({}, termId);
    expect(alinan).toEqual([termId]);
    birak?.();
    it?.({}, termId);
    expect(alinan).toHaveLength(1);
  });
});

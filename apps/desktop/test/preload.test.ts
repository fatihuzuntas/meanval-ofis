// Preload savunma katmanı testi: alt çerçeve ve yetkisiz kaynakta window.ofis açılmaz; modRev taşınır.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { KANALLAR, type OfisKoprusu } from '../src/ortak/kopru.js';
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

function pencereAyarla(deger: unknown): void {
  Object.defineProperty(globalThis, 'window', { value: deger, configurable: true, writable: true });
}

describe('preload/index.ts', () => {
  beforeEach(() => {
    vi.resetModules();
    exposeInMainWorld.mockClear();
    invoke.mockClear();
    on.mockClear();
    dinleyiciler.clear();
  });

  afterEach(() => {
    process.argv = eskiArgv;
    delete (globalThis as { window?: unknown }).window;
  });

  it('alt çerçevede (window.top !== window) window.ofis açılmaz ve dinleyici kurulmaz', async () => {
    const pencere = { top: {}, location: { href: 'file:///App/dist/renderer/index.html' } };
    pencereAyarla(pencere);
    process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}dosya:file:///App/dist/renderer/index.html`];

    await import('../src/preload/index.js');
    expect(exposeInMainWorld).not.toHaveBeenCalled();
    expect(on).not.toHaveBeenCalled();
  });

  it('izinli olmayan kaynakta window.ofis açılmaz', async () => {
    const pencere: { top?: unknown; location: { href: string } } = {
      location: { href: 'https://saldirgan.example/' },
    };
    pencere.top = pencere;
    pencereAyarla(pencere);
    process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}dosya:file:///App/dist/renderer/index.html`];

    await import('../src/preload/index.js');
    expect(exposeInMainWorld).not.toHaveBeenCalled();
    expect(on).not.toHaveBeenCalled();
  });

  it('izinli ana çerçevede window.ofis açılır ve cagir/abone modRev taşır', async () => {
    const pencere: { top?: unknown; location: { href: string } } = {
      location: { href: 'http://127.0.0.1:5173/' },
    };
    pencere.top = pencere;
    pencereAyarla(pencere);
    process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}koken:http://127.0.0.1:5173/`];

    await import('../src/preload/index.js');
    expect(exposeInMainWorld).toHaveBeenCalledTimes(1);
    expect(exposeInMainWorld.mock.calls[0]?.[0]).toBe('ofis');
    const kopru = exposeInMainWorld.mock.calls[0]?.[1] as OfisKoprusu;

    invoke.mockResolvedValueOnce({ ok: true, result: { lastEventId: 1 }, modRev: 3 });
    expect(await kopru.cagir('ofis.durum', {})).toEqual({ ok: true, result: { lastEventId: 1 }, modRev: 3 });

    const alinan: Array<{ id: number; modRev: number }> = [];
    const cik = kopru.abone(0, (o, rev) => alinan.push({ id: o.id, modRev: rev }));
    const olayDinleyici = dinleyiciler.get(KANALLAR.olay);
    const ornek = { id: 7, type: 'text', provider: 'demo', accountId: 'h', runId: 'r', seq: 1, ts: 1, text: 'a' } as KayitliOlay;
    // Geçersiz modRev yoksayılır, geçerli modRev iletilir.
    olayDinleyici?.({}, 'a1', ornek, undefined);
    olayDinleyici?.({}, 'a1', ornek, 4);
    expect(alinan).toEqual([{ id: 7, modRev: 4 }]);
    cik();

    // Dar Google giriş metodu: izinli olmayan URL preload'da engellenir; izinli URL main'e iletilir.
    invoke.mockClear();
    expect(await kopru.googleGirisAc('https://evil.example/auth')).toMatchObject({
      ok: false, hata: { kod: 'url_reddedildi' },
    });
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ ok: true });
    const gUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=1';
    expect(await kopru.googleGirisAc(gUrl)).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith(KANALLAR.googleGirisAc, gUrl);

    // Proje bağlantısı: yalnız kimlik ve tür main'e gider; adres hiç taşınmaz.
    invoke.mockClear();
    invoke.mockResolvedValueOnce({ ok: true });
    expect(await kopru.projeBaglantiAc('ark-web', 'canli')).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(KANALLAR.projeBaglantiAc, 'ark-web', 'canli');

    invoke.mockClear();
    invoke.mockResolvedValueOnce({ ok: true });
    expect(await kopru.terminalUzaktanAc()).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminalUzaktanAc);
    // Adres metinse geçer (main yeniden doğrular); metin değilse ya da çok uzunsa adressiz çağrılır.
    const rc = 'https://claude.ai/code/session_011CUabcDEF123';
    for (const [girdi, beklenen] of [[rc, [rc]], [42, []], ['x'.repeat(201), []]] as const) {
      invoke.mockClear();
      invoke.mockResolvedValueOnce({ ok: true });
      await kopru.terminalUzaktanAc(girdi as string);
      expect(invoke).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminalUzaktanAc, ...beklenen);
    }

    // Terminal bağlantısı: yalnız http(s) main'e gider, gerisi preload'da reddedilir.
    invoke.mockClear();
    invoke.mockResolvedValueOnce({ ok: true });
    expect(await kopru.terminalBaglantiAc?.('https://ornek.com/a')).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(KANALLAR.terminalBaglantiAc, 'https://ornek.com/a');
    invoke.mockClear();
    expect(await kopru.terminalBaglantiAc?.('javascript:alert(1)')).toMatchObject({ ok: false, hata: { kod: 'url_reddedildi' } });
    expect(invoke).not.toHaveBeenCalled();

    // Uzak oturum: yalnız koşu kimliği gider.
    invoke.mockClear();
    invoke.mockResolvedValueOnce({ ok: true });
    expect(await kopru.uzaktanAc('r1')).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(KANALLAR.uzaktanAc, 'r1');
  });
});

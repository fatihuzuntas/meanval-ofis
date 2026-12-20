// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { TerminalBaglantisi } from '../../src/renderer/sekmeler/terminal/xtermBagla.js';
import { tusIsleyici } from '../../src/renderer/sekmeler/terminal/xtermKur.js';
import { sahteKopru, sahteYuzey } from './yardimci.js';

// jsdom gerçek xterm çizmez; false dönüşte keypress'i işlememek xterm sözleşmesidir.
describe('xterm tuşları', () => {
  it('Shift+Enter dizisinde yalnız keydown yeni satır gönderir', () => {
    const yeniSatir = vi.fn();
    const isle = tusIsleyici(yeniSatir);
    const olaylar = ['keydown', 'keypress', 'keyup'].map((type) =>
      new KeyboardEvent(type, { key: 'Enter', shiftKey: true, cancelable: true }));
    expect(olaylar.map(isle)).toEqual([false, false, false]);
    expect(yeniSatir).toHaveBeenCalledOnce();
    expect(olaylar.map((e) => e.defaultPrevented)).toEqual([true, false, false]);
    expect(isle(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
    expect(isle(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isle(new KeyboardEvent('keydown', { key: 'A', shiftKey: true }))).toBe(true);
  });

  it('yeni satır terminale yalnız ESC ve CR gönderir', async () => {
    vi.useFakeTimers();
    try {
      const kopru = sahteKopru({ 'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
        'terminal.yaz': () => ({ ok: true }) });
      const b = new TerminalBaglantisi({ termId: '11111111-1111-4111-8111-111111111111',
        yuzey: sahteYuzey(), istemci: new RpcIstemcisi(kopru), durumDegisti: () => undefined,
        eksikDegisti: () => undefined, bildir: () => undefined });
      b.kayitModu(false);
      const isle = tusIsleyici(() => b.yeniSatir());
      for (const type of ['keydown', 'keypress', 'keyup']) isle(new KeyboardEvent(type, { key: 'Enter', shiftKey: true }));
      await vi.advanceTimersByTimeAsync(16);
      expect(kopru.cagrilar.filter((c) => c.method === 'terminal.yaz').map((c) => c.params))
        .toEqual([{ termId: b.termId, veri: '\x1b\r' }]);
      b.kapat();
    } finally { vi.useRealTimers(); }
  });
});

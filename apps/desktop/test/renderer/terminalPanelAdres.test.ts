// @vitest-environment jsdom
// Panel: "Claude'da aç" yakalanan RC oturum adresini gönderir (yoksa adressiz); Büyüt/Küçült, Esc ve yeniden kurulumda hatırlama.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { TerminalPaneli, useTerminalSekmeleri, type TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, sahteKopru, sahteYuzey } from './yardimci.js';

vi.mock('../../src/renderer/sekmeler/terminal/xtermKur.js', async () => {
  const { sahteYuzey: yuzey } = await import('./yardimci.js');
  return { xtermKur: () => yuzey(), tusIsleyici: () => () => true };
});

afterEach(cleanup);

const TERM = '33333333-3333-4333-8333-333333333333';
const HEDEF = { tur: 'proje' as const, projeId: 'acmeSite', ad: 'acmeSite' };
const sekme: TerminalSekmesi = {
  termId: TERM, sessionId: '44444444-4444-4444-8444-444444444444', hedef: HEDEF, hesapId: 'claude-is', baslik: 'katalog', uzaktan: true,
};
const RC = 'https://claude.ai/code/session_011CUabcDEF123xyz';
const b64 = (m: string) => btoa(Array.from(new TextEncoder().encode(m), (c) => String.fromCharCode(c)).join(''));

function kopruKur() {
  const kopru = sahteKopru({
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.yaz': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
    'terminal.liste': () => ({ oturumlar: [] }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  return kopru;
}

describe("Claude'da aç adresi", () => {
  it('PTY çıktısında yakalanan oturum adresini gönderir; bölünmüş parçalar birleşir', async () => {
    const kopru = kopruKur();
    ofisIle(createElement(TerminalPaneli, { sekme, gorunur: true, odak: 0, surdur: () => undefined, tekrarAc: () => undefined,
      yuzeyKur: () => sahteYuzey() }), { kopru });
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'terminal.abone')).toBe(true));
    const mesaj = `\x1b[2K/remote-control is active · Continue here, on your phone, or at ${RC}\r\n\x1b[2K> `;
    act(() => {
      kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 1, veri: b64(mesaj.slice(0, 80)) });
      kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 2, veri: b64(mesaj.slice(80)) });
    });
    fireEvent.click(screen.getByRole('button', { name: "Claude'da aç" }));
    await waitFor(() => expect(kopru.terminalUzaktanAdresleri).toEqual([RC]));
  });

  it('adres yakalanmadıysa adressiz çağırır (main genel adresi açar)', async () => {
    const kopru = kopruKur();
    ofisIle(createElement(TerminalPaneli, { sekme, gorunur: true, odak: 0, surdur: () => undefined, tekrarAc: () => undefined,
      yuzeyKur: () => sahteYuzey() }), { kopru });
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'terminal.abone')).toBe(true));
    act(() => kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 1, veri: b64('https://evil.example/code/session_011CUabcDEF123xyz\r\n> ') }));
    fireEvent.click(screen.getByRole('button', { name: "Claude'da aç" }));
    await waitFor(() => expect(kopru.terminalUzaktanAdresleri).toEqual([undefined]));
  });
});

describe('Büyüt', () => {
  it('başlığı ve yan listeyi gizler; Esc panel öğesinde küçültür, xterm içinde değil; yeniden kurulumda hatırlanır', async () => {
    const kopru = kopruKur();
    function Alan() {
      const sekmeler = useTerminalSekmeleri();
      const [anahtar, setAnahtar] = useState(0);
      return createElement('div', null,
        createElement('button', { onClick: () => sekmeler.ac(sekme) }, 'Aç'),
        createElement('button', { onClick: () => setAnahtar((n) => n + 1) }, 'Yeniden kur'),
        createElement(Gorevler, { key: anahtar, terminal: sekmeler }));
    }
    const { container } = ofisIle(createElement(Alan), { kopru });
    fireEvent.click(screen.getByRole('button', { name: 'Aç' }));
    const buyut = await screen.findByRole('button', { name: 'Büyüt' });
    expect(container.querySelector('.trm-sekme')?.hasAttribute('data-buyuk')).toBe(false);
    fireEvent.click(buyut);
    const kucult = screen.getByRole('button', { name: 'Küçült' });
    expect(kucult.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.trm-sekme')?.getAttribute('data-buyuk')).toBe('true');
    expect((container.querySelector('.trm-sol') as HTMLElement).hidden).toBe(true);

    fireEvent.keyDown(container.querySelector('.trm-xterm') as Element, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Küçült' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Yeniden kur' }));
    expect(container.querySelector('.trm-sekme')?.getAttribute('data-buyuk')).toBe('true');

    fireEvent.keyDown(screen.getByRole('button', { name: 'Küçült' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Büyüt' }).getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.trm-sekme')?.hasAttribute('data-buyuk')).toBe(false);
    expect((container.querySelector('.trm-sol') as HTMLElement).hidden).toBe(false);
  });
});

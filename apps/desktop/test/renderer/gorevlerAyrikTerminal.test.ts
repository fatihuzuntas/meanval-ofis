// @vitest-environment jsdom
// Görevler, terminaller ayrık penceredeyken: panel kurulmaz (abonelik yok), "Terminaller ayrı pencerede · Öne getir"
// notu, sekme tıklaması o oturumu ayrık pencerede öne getirir; ayrık mod kapanınca liste tazelenip canlılar geri eklenir.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, Fragment, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { useTerminalSekmeleri, type TerminalSekmeleriEkle } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, sahteKopru, sahteYuzey, type SahteKopru } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));
vi.mock('../../src/renderer/sekmeler/terminal/xtermKur.js', () => ({ xtermKur: () => sahteYuzey() }));

afterEach(cleanup);

const T1 = '33333333-3333-4333-8333-333333333333';
const T2 = '55555555-5555-4555-8555-555555555555';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const A = { tur: 'proje' as const, projeId: 'alfa', ad: 'Alfa Proje' };
const B = { tur: 'proje' as const, projeId: 'beta', ad: 'Beta Proje' };
const oturum = (termId: string, hedef: typeof A) => ({ termId, sessionId: OTURUM, hedef, hesapId: 'claude-is', durum: 'canli', baslangic: 1, sonEtkinlik: 2 });
const say = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).length;

let eri: TerminalSekmeleriEkle | null = null;

function kur() {
  let oturumlar = [oturum(T1, A)];
  const kopru = sahteKopru({
    'terminal.liste': () => ({ oturumlar }),
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.yaz': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  const oneGetir = vi.fn<(termId?: string) => void>(() => undefined);
  function Sarici() {
    const terminal = useTerminalSekmeleri();
    const [ayrik, setAyrik] = useState(true);
    eri = terminal;
    return createElement(Fragment, null,
      createElement('button', { type: 'button', 'aria-label': 'ayrığı değiştir', onClick: () => setAyrik((a) => !a) }),
      createElement(Gorevler, { terminal, terminalBaska: ayrik, terminalAyrik: ayrik ? { oneGetir } : undefined }));
  }
  ofisIle(createElement(Sarici), { kopru });
  return { kopru, oneGetir, oturumlarAyarla: (l: typeof oturumlar) => { oturumlar = l; } };
}

const sekmeListesi = () => screen.getByRole('list', { name: 'Açık terminaller' });

describe('Görevler, terminaller ayrık pencerede', () => {
  it('not ve "Öne getir"; panel kurulmaz; sekme tıklaması o oturumu öne getirir', async () => {
    const { kopru, oneGetir } = kur();
    expect(await screen.findByText(/Terminaller ayrı pencerede/)).toBeTruthy();
    await waitFor(() => expect(within(sekmeListesi()).getAllByRole('button', { name: 'Alfa Proje' })).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Öne getir' }));
    expect(oneGetir).toHaveBeenLastCalledWith();
    fireEvent.click(within(sekmeListesi()).getByRole('button', { name: 'Alfa Proje' }));
    expect(oneGetir).toHaveBeenLastCalledWith(T1);
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('.trm-panel-kap')).toBeNull();
    expect(say(kopru, 'terminal.abone')).toBe(0);
  });

  it('ayrık mod kapanınca liste tazelenir, ayrık pencerede açılan canlı oturum eklenir ve panel kurulur', async () => {
    const { kopru, oturumlarAyarla } = kur();
    await waitFor(() => expect(eri?.liste.map((t) => t.termId)).toEqual([T1]));
    const once = say(kopru, 'terminal.liste');
    oturumlarAyarla([oturum(T1, A), oturum(T2, B)]);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'ayrığı değiştir' })); });
    await waitFor(() => expect(eri?.liste.map((t) => t.termId)).toEqual([T1, T2]));
    expect(say(kopru, 'terminal.liste')).toBeGreaterThan(once);
    expect(screen.queryByText(/Terminaller ayrı pencerede/)).toBeNull();
    await waitFor(() => expect(say(kopru, 'terminal.abone')).toBeGreaterThanOrEqual(1));
  });
});

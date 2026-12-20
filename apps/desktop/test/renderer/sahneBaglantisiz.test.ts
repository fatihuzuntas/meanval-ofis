// @vitest-environment jsdom
// Bulgu P2-10 (dalga 17): host bağlantısı yokken sahne önerilen ofis tohumunu gerçekmiş gibi çizmesin; "Host bağlantısı
// yok" boş durumu görünür. Demo yalnız açıkça seçilince (Demo görev) çizilir. Tuval three'siz sahteyle değiştirilir.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { SahneKatmani } from '../../src/renderer/sahne/SahneKatmani.js';

vi.mock('../../src/renderer/sahne/SahneTuvali.js', () => ({
  SahneTuvali: () => createElement('div', { 'data-testid': 'tuval' }, 'sahte tuval'),
}));

const eskiWebgl = (window as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext;
beforeEach(() => {
  (window as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext = function sahteWebgl() {};
  useSahneDeposu.setState({ tur: null, sinema: false, acik: true, demoCalisiyor: false, oynatimCalisiyor: false });
});
afterEach(() => {
  cleanup();
  (window as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext = eskiWebgl;
  document.documentElement.className = '';
});

describe('bulgu P2-10 · bağlantısız sahne', () => {
  it('host bağlı değilken tohum ofis çizilmez; boş durum görünür', async () => {
    render(createElement(SahneKatmani, { kayitModu: false, odakKurum: null, hostBagli: false }));
    expect(screen.getByText('Host bağlantısı yok')).toBeTruthy();
    expect(screen.queryByTestId('tuval')).toBeNull();
  });

  it('demo açıkça seçilince demo çizilir; durdurulunca boş duruma dönülür', async () => {
    render(createElement(SahneKatmani, { kayitModu: false, odakKurum: null, hostBagli: false }));
    fireEvent.click(screen.getByText('Demo ofisi göster'));
    expect(useSahneDeposu.getState().demoCalisiyor).toBe(true);
    expect(await screen.findByTestId('tuval')).toBeTruthy();
    expect(screen.queryByText('Host bağlantısı yok')).toBeNull();
    act(() => useSahneDeposu.getState().demoDurdur());
    expect(screen.queryByTestId('tuval')).toBeNull();
    expect(screen.getByText('Host bağlantısı yok')).toBeTruthy();
  });

  it('host bağlıyken sahne çizilir, boş durum yok', async () => {
    render(createElement(SahneKatmani, { kayitModu: false, odakKurum: null, hostBagli: true }));
    expect(await screen.findByTestId('tuval')).toBeTruthy();
    expect(screen.queryByText('Host bağlantısı yok')).toBeNull();
  });
});

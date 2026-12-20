// @vitest-environment jsdom
// Bellek kritik: 3B sahne tuvali (WebGL bağlamı) sökülür, yerinde not; kademe düşünce tuval yeniden kurulur.
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KaynakKademesi } from '@ofis/contracts';
import { BellekKademeBaglami } from '../../src/renderer/durum/kaynakDurumu.js';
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

const sahne = (kademe: KaynakKademesi) => createElement(BellekKademeBaglami.Provider, { value: kademe },
  createElement(SahneKatmani, { kayitModu: false, odakKurum: null, hostBagli: true }));

describe('bellek kademesine göre sahne', () => {
  it('kritikte tuval sökülür ve not görünür; normale dönünce tuval geri kurulur', async () => {
    const g = render(sahne('normal'));
    expect(await screen.findByTestId('tuval')).toBeTruthy();

    g.rerender(sahne('kritik'));
    expect(screen.queryByTestId('tuval')).toBeNull();
    expect(screen.getByText('Bellek kritik: sahne duraklatıldı')).toBeTruthy();

    g.rerender(sahne('uyari'));
    expect(await screen.findByTestId('tuval')).toBeTruthy();
    expect(screen.queryByText('Bellek kritik: sahne duraklatıldı')).toBeNull();
  });
});

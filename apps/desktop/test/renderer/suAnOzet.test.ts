// @vitest-environment jsdom
// Canlı tur Y3: Şu An özet satırı esnek dizilimde madde imi taşımaz (imler önceki öğenin metnine biniyordu).
import { cleanup, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SimdiDurumSonucu } from '@ofis/contracts';
import { SuAn } from '../../src/renderer/sekmeler/SuAn.js';
import { ofisIle, sahteKopru } from './yardimci.js';

const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));
const STIL = readFileSync(`${KOK}src/renderer/stil.css`, 'utf8');

beforeAll(() => {
  const s = document.createElement('style');
  s.textContent = STIL;
  document.head.append(s);
});
afterEach(cleanup);

const simdi = (): SimdiDurumSonucu => ({
  observedAt: 1, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [],
  quotas: [], kurumKullanimi: [], bekleyenOnay: 0,
});

describe('Şu An özet satırı (canlı tur Y3)', () => {
  it('özet listesi madde imsiz ve dolgusuz; öğeler esnek satırda aralıklı', async () => {
    const kopru = sahteKopru({ 'simdi.durum': simdi });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    const ul = await screen.findByRole('list', { name: 'Operasyon sayıları' });
    const s = getComputedStyle(ul);
    expect(s.listStyleType).toBe('none');
    expect(s.paddingLeft).toBe('0px');
    expect(s.display).toBe('flex');
    expect(s.gap).toBe('14px');
  });
});

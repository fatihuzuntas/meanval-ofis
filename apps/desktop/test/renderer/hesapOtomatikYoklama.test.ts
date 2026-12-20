// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Hesaplar } from '../../src/renderer/sekmeler/Hesaplar.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const simdiDurum = (quotas: unknown[]) => ({
  observedAt: 1, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [], quotas, kurumKullanimi: [], bekleyenOnay: 0,
});
const kota = (hesapId: string, observedAt: number | null) => ({
  hesapId, hesapEtiketi: null, saglayici: 'claude', saglik: 'hazir', limitBitis: null, pencereler: [],
  source: 'yokla', observedAt, confidence: observedAt === null ? 'unknown' : 'verified', stale: false,
});

describe('Hesaplar açılışta otomatik yoklama', () => {
  it('eski ya da gözlemsiz hesabı bir kez yoklar, taze olana dokunmaz', async () => {
    const kopru = sahteKopru({
      'sahne.yerlesim': () => ({ kayitModu: false, observedAt: 1, calisiyor: [], girdi: { kurumlar: [], odalar: [], calisanlar: [], projeler: [] } }),
      'simdi.durum': () => simdiDurum([kota('eski-hesap', Date.now() - 60 * 60_000), kota('taze-hesap', Date.now() - 60_000), kota('yeni-hesap', null)]),
      'hesap.liste': () => ({ hesaplar: [] }),
      'hesap.yokla': () => ({ hesaplar: [] }),
    });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    await screen.findByRole('heading', { level: 4, name: 'taze-hesap · claude' });
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'hesap.yokla')).toHaveLength(2));
    const idler = kopru.cagrilar.filter((c) => c.method === 'hesap.yokla').map((c) => (c.params as { hesapId: string }).hesapId);
    expect(idler.sort()).toEqual(['eski-hesap', 'yeni-hesap']);
  });
});

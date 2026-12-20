// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { paraMetni } from '../../src/renderer/ortak/bicim.js';
import { EkIsler } from '../../src/renderer/sekmeler/musteriler/EkIsler.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
it('müşteri kararlarını kayıt modunda istemez', async () => {
  const kopru = sahteKopru({});
  ofisIle(createElement(EkIsler, { musteriId: '11111111-1111-4111-8111-111111111111', aktif: true }), { kopru, kayitModu: true });
  await waitFor(() => expect(screen.getByText('Kayıt modunda gizli')).toBeTruthy());
  expect(kopru.cagrilar).toHaveLength(0);
});
it('her karar kendi para birimiyle gösterilir', async () => {
  const karar = (ref: string, paraBirimi: 'TRY' | 'EUR') => ({
    ref, musteriId: '11111111-1111-4111-8111-111111111111', olusturmaAt: Date.UTC(2026, 10, 25), katalogSurumu: 1,
    onerilenKurus: 10_000, onaylananKurus: null, duzeltmeEtiketi: null, durum: 'oneri', musteriSonucu: null, teklifId: null,
    dayanak: 'kataloglu', paraBirimi,
  });
  const kopru = sahteKopru({ 'fiyat.kararlar': () => ({ gizli: false, kararlar: [karar(`fk-${'a'.repeat(32)}`, 'TRY'), karar(`fk-${'b'.repeat(32)}`, 'EUR')] }) });
  ofisIle(createElement(EkIsler, { musteriId: '11111111-1111-4111-8111-111111111111', aktif: true }), { kopru });
  const satirlar = await screen.findAllByRole('listitem');
  expect(satirlar[0]?.textContent).toContain(paraMetni(10_000, 'TRY'));
  expect(satirlar[1]?.textContent).toContain(paraMetni(10_000, 'EUR'));
});

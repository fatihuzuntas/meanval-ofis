// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { FaturaKuyrugu } from '../../src/renderer/sekmeler/finans/FaturaKuyrugu.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
it('v4 kesiti beklenirken bilgi gösterir', async () => {
  const kopru = sahteKopru({ 'fatura.kuyruk': () => ({ gizli: false, hazir: false, kesitAt: null, cekildiAt: null, ozet: [], satirlar: [] }) });
  ofisIle(createElement(FaturaKuyrugu, { aktif: true, onayAc: () => undefined }), { kopru });
  expect(await screen.findByText('Showcase v4 kesiti bekleniyor')).toBeTruthy();
});
it('kayıt modunda kuyruğu istemez', async () => {
  const kopru = sahteKopru({}); ofisIle(createElement(FaturaKuyrugu, { aktif: true, onayAc: () => undefined }), { kopru, kayitModu: true });
  await waitFor(() => expect(screen.getByText('Kayıt modunda gizli')).toBeTruthy());
  expect(kopru.cagrilar).toHaveLength(0);
});
it('sınıf süzgecini host\'a iletir; satırdan açılan kartın kimliğini Onay kutusuna taşır', async () => {
  const satir = {
    odemeId: '55555555-5555-4555-8555-555555555555', musteriId: '11111111-1111-4111-8111-111111111111', musteriAdi: 'Ornek', hizmetId: null,
    aciklama: 'Yıllık bakım', odemeDurumu: 'odendi', tutar: { kurus: 500050, paraBirimi: 'TRY' }, vade: '2026-01-05', odemeTarihi: '2026-01-20',
    sinif: 'odendi_kesilmedi', neden: null, muafGerekce: null, kartAcilabilir: true,
    fatura: { id: '00000000-0000-4000-8000-000000000065', tur: 'e_arsiv', durum: 'taslak', belgeNo: null, belgeTarihi: null },
  };
  const kopru = sahteKopru({
    'fatura.kuyruk': () => ({ gizli: false, hazir: true, kesitAt: null, cekildiAt: null, ozet: [], satirlar: [satir] }),
    'fatura.kartAc': () => ({ oneriId: 42 }),
  });
  const acilan: number[] = [];
  ofisIle(createElement(FaturaKuyrugu, { aktif: true, onayAc: (id: number) => { acilan.push(id); } }), { kopru });
  (await screen.findByRole('button', { name: 'Onay kutusunda aç' })).click();
  await waitFor(() => expect(acilan).toEqual([42]));
  expect(kopru.cagrilar.find((c) => c.method === 'fatura.kartAc')?.params).toEqual({ odemeId: satir.odemeId });
  const secim = screen.getByLabelText('Sınıf') as HTMLSelectElement;
  fireEvent.change(secim, { target: { value: 'kesildi_odenmedi' } });
  await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'fatura.kuyruk'
    && JSON.stringify(c.params) === JSON.stringify({ sinif: 'kesildi_odenmedi' }))).toBe(true));
});

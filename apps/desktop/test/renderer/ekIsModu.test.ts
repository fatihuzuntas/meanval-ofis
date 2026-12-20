// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { EkIsModu } from '../../src/renderer/sekmeler/ekis/EkIsModu.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
it('kayıt modunda müşteri ve kapsam istenmez', async () => {
  const kopru = sahteKopru({});
  ofisIle(createElement(EkIsModu, { onayAc: () => undefined, tarifeAc: () => undefined }), { kopru, kayitModu: true });
  await waitFor(() => expect(screen.getByText('Kayıt modunda gizli')).toBeTruthy());
  expect(kopru.cagrilar).toHaveLength(0);
});

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const satir = (id: string, ad: string) => ({
  id, ad, sirket: null, crmDurumu: 'aktif', iliski: 'dogrudan', arsivli: false, kaynaktaSilindi: false, hizmetAdedi: 0,
  sahiplikBelirsizAdedi: 0, sonrakiYenileme: null, gecikmisOdemeAdedi: 0,
  acikAlacak: { TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 },
});
const liste = () => ({ gizli: false, durum: 'guncel', kesitAt: null, cekildiAt: null, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [satir(A, 'Alfa'), satir(B, 'Beta')] });

it('A için geç dönen kapsam, müşteri B seçildiyse ekrana yazılmaz ve taslak sıfırlanır', async () => {
  let coz: (v: unknown) => void = () => undefined;
  const kopru = sahteKopru({
    'musteri.liste': liste,
    'ekIs.kapsam': () => new Promise((r) => { coz = r; }),
  });
  ofisIle(createElement(EkIsModu, { onayAc: () => undefined, tarifeAc: () => undefined }), { kopru });
  const secim = await screen.findByLabelText('Müşteri') as HTMLSelectElement;
  await waitFor(() => expect(secim.options).toHaveLength(3));
  fireEvent.change(secim, { target: { value: A } });
  fireEvent.change(screen.getByLabelText('İş açıklaması'), { target: { value: 'iki yeni sayfa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kapsamı çıkar' }));
  await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'ekIs.kapsam')).toBe(true));
  fireEvent.change(secim, { target: { value: B } });
  await act(async () => {
    coz({ tur: 'kapsam', kalemler: [{ kalem: 'yeni_sayfa', adet: 2, karmasiklik: 'basit', belirsizlik: null, kanit: 'iki yeni sayfa', bakimKapsaminda: false }], sorular: ['A sorusu'], atilanAdet: 0 });
    await Promise.resolve();
  });
  expect(screen.queryByText('A sorusu')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Fiyat kartı aç' })).toBeNull();
});

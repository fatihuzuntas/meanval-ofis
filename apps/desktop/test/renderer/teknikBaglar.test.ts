// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { TeknikBaglar } from '../../src/renderer/sekmeler/musteriler/TeknikBaglar.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
it('yerel bağı ekler ve listeyi yeniler', async () => {
  const musteriId = '11111111-1111-4111-8111-111111111111';
  const bag = { id: 1, musteriId, tur: 'proje', deger: 'ornek', durum: 'onayli', kaynak: 'elle', olusturmaAt: 1, kararAt: null, gosterim: { ad: null, canliDurum: null, bitisGun: null } };
  let eklendi = false; const kopru = sahteKopru({ 'musteri.baglar': () => ({ gizli: false, baglar: eklendi ? [bag] : [] }), 'musteri.bagEkle': () => { eklendi = true; return { bag }; } });
  ofisIle(createElement(TeknikBaglar, { musteriId, aktif: true }), { kopru });
  await screen.findByText('Teknik bağ yok.'); fireEvent.change(screen.getByLabelText('Değer'), { target: { value: 'ornek' } }); fireEvent.click(screen.getByRole('button', { name: 'Ekle' }));
  await waitFor(() => expect(screen.getByText(/ornek/)).toBeTruthy()); expect(kopru.cagrilar).toContainEqual({ method: 'musteri.bagEkle', params: { musteriId, tur: 'proje', deger: 'ornek' } });
});

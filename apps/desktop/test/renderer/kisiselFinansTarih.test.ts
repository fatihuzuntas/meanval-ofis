// @vitest-environment jsdom
// Kişisel finans ekleme formu: varsayılan tarih İstanbul bugünüdür; açık kalan form gün değişince bayatlamaz.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const zarf = (deger: unknown) => ({ sinif: 'finans', deger });
const bos = {
  'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
  'kfinans.liste': () => zarf([]),
  'kfinans.toplam': () => zarf([]),
  'kfinans.rapor': () => zarf({ ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] }),
  'kfinans.kaydet': () => zarf({ id: '22222222-2222-4222-8222-222222222222' }),
};

async function formAc(an: Date) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(an);
  const kopru = sahteKopru(bos);
  ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('tab', { name: 'Finans' }));
  const form = await screen.findByRole('region', { name: 'Hareket ekle' });
  return { kopru, form, tarih: within(form).getByLabelText('Tarih:') as HTMLInputElement };
}

it('varsayılan tarih İstanbul bugünüdür', async () => {
  expect((await formAc(new Date('2026-11-24T12:00:00Z'))).tarih.value).toBe('2026-11-24');
  cleanup();
  expect((await formAc(new Date('2026-11-30T21:05:00Z'))).tarih.value).toBe('2026-12-01');
});

it('elle seçilen tarih aynen kaydedilir', async () => {
  const { kopru, form, tarih } = await formAc(new Date('2026-11-24T12:00:00Z'));
  fireEvent.change(tarih, { target: { value: '2026-10-05' } });
  fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '10' } });
  fireEvent.change(within(form).getByLabelText('Kategori:'), { target: { value: 'Yemek' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'kfinans.kaydet')?.params).toMatchObject({ tarih: '2026-10-05' }));
});

it('elle seçilmeyen tarih gün değişince kayıtta bugüne tazelenir', async () => {
  const { kopru, form } = await formAc(new Date('2026-11-24T20:00:00Z'));
  vi.setSystemTime(new Date('2026-11-24T22:30:00Z'));
  fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '10' } });
  fireEvent.change(within(form).getByLabelText('Kategori:'), { target: { value: 'Yemek' } });
  expect((within(form).getByLabelText('Tarih:') as HTMLInputElement).value).toBe('2026-11-25');
  fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'kfinans.kaydet')?.params).toMatchObject({ tarih: '2026-11-25' }));
});

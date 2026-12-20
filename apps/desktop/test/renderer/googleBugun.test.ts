// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { BugunYapilacaklar } from '../../src/renderer/sekmeler/Kisisel/BugunYapilacaklar.js';
import { GoogleIstemciFormu } from '../../src/renderer/sekmeler/baglantilar/GoogleIstemciFormu.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

it('yerel görevler önce, Google vadeli ve tarihsiz görevler salt okunur gösterilir', async () => {
  const oge = (id: string, kaynak: 'yerel' | 'harici', vade: string | null, rozet?: 'google' | 'mac') => ({
    id, kaynak, ...(rozet === undefined ? {} : { rozet }), tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: kaynak === 'yerel' ? 1 : null,
    vade, vadeSaati: null, atandi: false, atanabilir: false, baslik: { sinif: 'ozel', deger: id }, govde: { sinif: 'ozel', deger: '' },
  });
  const kopru = sahteKopru({ 'not.liste': () => ({ ogeler: [oge('google', 'harici', null, 'google'), oge('yerel', 'yerel', '2026-11-23'), oge('mac', 'harici', '2026-11-23', 'mac'), oge('yarin', 'harici', '2026-11-24', 'google')] }) });
  ofisIle(createElement(BugunYapilacaklar, { aktif: true, simdi: Date.UTC(2026, 10, 23) }), { kopru });
  const kart = await screen.findByRole('region', { name: 'Bugünkü yapılacaklar' });
  await waitFor(() => expect(within(kart).getAllByRole('listitem')).toHaveLength(2));
  expect(within(kart).getAllByRole('listitem').map(x => x.textContent)).toEqual(['yerel TamamlaYarına', 'google Google']);
  expect(within(within(kart).getAllByRole('listitem')[1]!).queryByRole('button')).toBeNull();
});

it('Google formu geçerli bilgileri yollar ve alanları temizler', async () => {
  const kopru = sahteKopru({ 'baglanti.googleIstemciYaz': () => ({ tamam: true }) });
  ofisIle(createElement(GoogleIstemciFormu, { durum: 'yok', yenile: () => undefined }), { kopru });
  const id = screen.getByLabelText('Google istemci kimliği') as HTMLInputElement;
  const sir = screen.getByLabelText('Google istemci gizlisi') as HTMLInputElement;
  fireEvent.change(id, { target: { value: '12345678.apps.googleusercontent.com' } });
  fireEvent.change(sir, { target: { value: 'GOCSPX-test12345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Google istemcisini kaydet' }));
  await screen.findByText('Google istemcisi kaydedildi.');
  expect([id.value, sir.value]).toEqual(['', '']);
  expect(kopru.cagrilar.some(c => c.method === 'baglanti.googleIstemciYaz')).toBe(true);
});

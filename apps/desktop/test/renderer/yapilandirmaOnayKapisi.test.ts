// @vitest-environment jsdom
// Onay kapısı: kısa listede açılan details, sonradan gelen uzun listeyi görülmüş saymaz.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { YapilandirmaOnayi } from '../../src/renderer/ortak/YapilandirmaOnayi.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const OZET_A = Array(4).fill('a'.repeat(16)).join('-');
const OZET_B = Array(4).fill('b'.repeat(16)).join('-');
const degisiklik = (i: number) => ({ yol: `alan.${i}`, kategori: 'ag', aciklama: 'Açıklama', hedef: null });

describe('Yapılandırma onay kapısı', () => {
  it('A kısa liste açıkken B uzun liste gelince onay pasif kalır; liste açılınca etkinleşir', async () => {
    let sonraki = false;
    const kopru = sahteKopru({
      'config.yenidenYukle': () => sonraki
        ? { durum: 'onay_bekliyor', ozet: null, bekleyenOzet: OZET_B, degisiklikler: Array.from({ length: 8 }, (_, i) => degisiklik(i)) }
        : { durum: 'onay_bekliyor', ozet: null, bekleyenOzet: OZET_A, degisiklikler: [degisiklik(0)] },
    });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Yapılandırma onayı' });
    const onay = () => within(screen.getByRole('region', { name: 'Yapılandırma onayı' })).getByRole('button', { name: 'Değişiklikleri onayla' }) as HTMLButtonElement;
    expect(kart.querySelector('details')?.open).toBe(true);
    expect(onay().disabled).toBe(false);

    sonraki = true;
    await act(async () => { fireEvent.click(within(kart).getByRole('button', { name: 'Yeniden denetle' })); });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Yapılandırma onayı' }).querySelectorAll('li').length).toBe(8));
    const yeni = screen.getByRole('region', { name: 'Yapılandırma onayı' });
    expect(yeni.querySelector('details')?.open).toBe(false);
    expect(onay().disabled).toBe(true);
    expect(within(yeni).getByText('Onaylamak için önce değişiklik listesini açın')).toBeTruthy();

    const d = yeni.querySelector('details') as HTMLDetailsElement;
    await act(async () => { d.open = true; d.dispatchEvent(new Event('toggle')); });
    await waitFor(() => expect(onay().disabled).toBe(false));
  });
});

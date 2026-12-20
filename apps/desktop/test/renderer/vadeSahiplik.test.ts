// @vitest-environment jsdom
// Vadeler satırında müşteri yansımasından gelen ödeme yönü rozeti ("Tahsil et" / "Müşteri öder").
import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { VadeKalemi, VadeListeSonucu } from '@ofis/contracts';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const bos = () => ({ toplamKurus: 0, adet: 0 });
const toplam = { TRY: bos(), USD: bos(), EUR: bos(), eksikTutarAdedi: 0 };

function yanit(kalemler: VadeKalemi[]): VadeListeSonucu {
  return {
    isGunu: '2026-11-25', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
    toplamlar: { tahsil: toplam, yenile: toplam, ode: toplam }, ipuclari: [],
  };
}

function hizmetKalemi(id: string, etiket: string, odemeYonu?: VadeKalemi['odemeYonu']): VadeKalemi {
  return {
    kaynak: 'customer_service', kaynakId: id, kurum: 'meanval', tur: 'alan_adi', yon: 'yenile',
    vade: '2026-12-10', kalanGun: 15, dilim: 'gun_8_30', sinif: 'is', etiket,
    ...(odemeYonu === undefined ? {} : { odemeYonu }),
  };
}

describe('Vadeler sahiplik ödeme yönü rozeti', () => {
  it('tahsil_et → "Tahsil et", musteri_oder → "Müşteri öder"; alan yoksa ek rozet yok', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => yanit([
        hizmetKalemi('s1', 'Bakım paketi', 'tahsil_et'),
        hizmetKalemi('s2', 'Müşteri domaini', 'musteri_oder'),
        hizmetKalemi('s3', 'Belirsiz hizmet'),
      ]),
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });

    const tablo = await screen.findByRole('table', { name: 'Vade takvimi' });
    const satirlar = within(tablo).getAllByRole('row');
    expect(within(satirlar[1]!).getByText('Tahsil et').closest('[data-ton]')?.getAttribute('data-ton')).toBe('iyi');
    expect(within(satirlar[2]!).getByText('Müşteri öder').closest('[data-ton]')?.getAttribute('data-ton')).toBe('durgun');
    expect(within(satirlar[3]!).queryByText('Tahsil et')).toBeNull();
    expect(within(satirlar[3]!).queryByText('Müşteri öder')).toBeNull();
  });

  it('kayıt modunda ödeme yönü rozeti gösterilmez', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => yanit([hizmetKalemi('s1', 'Bakım paketi', 'tahsil_et')]),
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByRole('table', { name: 'Vade takvimi' });
    expect(screen.queryByText('Tahsil et')).toBeNull();
  });
});

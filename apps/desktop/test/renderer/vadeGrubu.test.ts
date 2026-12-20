// @vitest-environment jsdom
// Öneri 4 / v4 §27.2 kabul 2: ilişkili tahsilat, ödeme ve yenileme tek kartta; önerilen ve onaylı bağ ayrı.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { VadeKalemi, VadeListeSonucu } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../src/renderer/ortak/bicim.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const bos = () => ({ toplamKurus: 0, adet: 0 });
const toplam = (usd: number) => ({ TRY: bos(), USD: { toplamKurus: usd, adet: usd > 0 ? 1 : 0 }, EUR: bos(), eksikTutarAdedi: 0 });

function k(ek: Partial<VadeKalemi> & Pick<VadeKalemi, 'kaynak' | 'kaynakId' | 'yon' | 'vade'>): VadeKalemi {
  return { kurum: 'meanval', tur: 'domain', kalanGun: 5, dilim: 'gun_1_7', sinif: 'is', ...ek };
}

function yanit(kalemler: VadeKalemi[]): VadeListeSonucu {
  return {
    isGunu: '2026-06-01', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
    toplamlar: { tahsil: toplam(0), yenile: toplam(2500), ode: toplam(1200) }, ipuclari: [],
  };
}

const acikKalemler = (): VadeKalemi[] => [
  k({ kaynak: 'bill', kaynakId: 'bill-dom', yon: 'ode', vade: '2026-06-03', grup: 'G1', bagDurumu: 'oneri',
    etiket: 'Kayıt firması', alanAdi: 'ornek.com', tutar: { kurus: 1200, paraBirimi: 'USD' } }),
  k({ kaynak: 'payment', kaynakId: 'pay-1', yon: 'tahsil', tur: 'taksit', vade: '2026-06-05', etiket: 'Tekil taksit' }),
  k({ kaynak: 'bill', kaynakId: 'bill-vps', yon: 'ode', vade: '2026-06-10', tur: 'sunucu', grup: 'G2',
    bagDurumu: 'onayli', etiket: 'Bulut faturası', tutar: { kurus: 9000, paraBirimi: 'TRY' } }),
  k({ kaynak: 'customer_service', kaynakId: 'srv-vps', yon: 'yenile', vade: '2026-06-15', tur: 'sunucu', grup: 'G2',
    bagDurumu: 'onayli', etiket: 'Müşteri sunucusu', dilim: 'gun_8_30', tutar: { kurus: 30000, paraBirimi: 'EUR' } }),
  k({ kaynak: 'customer_service', kaynakId: 'srv-dom', yon: 'yenile', vade: '2026-06-20', tur: 'alan_adi', grup: 'G1',
    bagDurumu: 'oneri', etiket: 'Müşteri alan adı', alanAdi: 'ornek.com', dilim: 'gun_8_30',
    tutar: { kurus: 2500, paraBirimi: 'USD' } }),
];

describe('Vadeler ilişkili grup kartı', () => {
  it('aynı gruptaki ödeme ve yenileme tek kartta iki ayrı tarih, yön ve para birimiyle görünür', async () => {
    const kopru = sahteKopru({ 'vade.liste': () => yanit(acikKalemler()) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('rowgroup', { name: 'İlişkili vadeler · ornek.com' });
    const satirlar = within(kart).getAllByRole('row');
    expect(satirlar).toHaveLength(3);
    expect(within(kart).getByText('Önerilen bağ')).toBeTruthy();
    expect(within(kart).queryByText('Onaylı bağ')).toBeNull();
    expect(within(satirlar[1]!).getByText('Öde')).toBeTruthy();
    expect(within(satirlar[1]!).getByText(paraMetni(1200, 'USD'))).toBeTruthy();
    expect(within(satirlar[1]!).getByText(tarihMetni('2026-06-03'), { exact: false })).toBeTruthy();
    expect(within(satirlar[2]!).getByText('Yenile')).toBeTruthy();
    expect(within(satirlar[2]!).getByText(paraMetni(2500, 'USD'))).toBeTruthy();
    expect(within(satirlar[2]!).getByText(tarihMetni('2026-06-20'), { exact: false })).toBeTruthy();
    expect(within(satirlar[0]!).getByText(/2 kalem/).textContent)
      .toContain(`${tarihMetni('2026-06-03')} → ${tarihMetni('2026-06-20')}`);

    const onayli = screen.getByRole('rowgroup', { name: 'İlişkili vadeler · Bulut faturası' });
    expect(within(onayli).getByText('Onaylı bağ')).toBeTruthy();
    expect(within(onayli).getByText(paraMetni(9000, 'TRY'))).toBeTruthy();
    expect(within(onayli).getByText(paraMetni(30000, 'EUR'))).toBeTruthy();

    // Tekil kalem kart dışında; tüm kalemler bir kez çizilir, toplamlar host'tan olduğu gibi.
    const tablo = screen.getByRole('table', { name: 'Vade takvimi' });
    expect(within(tablo).getAllByText(/Tekil taksit|Kayıt firması|Bulut faturası|Müşteri sunucusu|Müşteri alan adı/))
      .toHaveLength(6); // Bulut faturası başlıkta ve satırda
    expect(screen.getByText(paraMetni(1200, 'USD'), { selector: '.t-tutarlar .t-tutar' })).toBeTruthy();
    expect(screen.getAllByText('(1 kalem)')).toHaveLength(2);
  });

  it('karma grupta her satır kendi bağ rozetini taşır; süzgeç grubu bölerse tek satır kalır', async () => {
    const kalemler = acikKalemler();
    kalemler[0] = { ...kalemler[0]!, bagDurumu: 'onayli' };
    const kopru = sahteKopru({ 'vade.liste': () => yanit(kalemler) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('rowgroup', { name: 'İlişkili vadeler · ornek.com' });
    expect(within(kart).getByText('Kısmen onaylı')).toBeTruthy();
    const [, ilk, ikinci] = within(kart).getAllByRole('row');
    expect(within(ilk!).getByText('Onaylı bağ')).toBeTruthy();
    expect(within(ikinci!).getByText('Önerilen bağ')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /1–7 gün/ }));
    expect(screen.queryByRole('rowgroup', { name: /İlişkili vadeler/ })).toBeNull();
    expect(screen.getByText('Kayıt firması')).toBeTruthy();
  });

  it('kayıt modunda kart başlığı takma addır; etiket, alan adı ve eylem DOM\'a girmez', async () => {
    // Host kayıt görünümü: etiket tür etiketi, alan adı ve tutar yok, grup opak.
    const kalemler: VadeKalemi[] = [
      k({ kaynak: 'bill', kaynakId: 'o1', kurum: 'Kurum 1', yon: 'ode', vade: '2026-06-03', grup: 'opak-a',
        bagDurumu: 'oneri', etiket: 'Alan adı' }),
      k({ kaynak: 'customer_service', kaynakId: 'o2', kurum: 'Kurum 1', yon: 'yenile', vade: '2026-06-20',
        tur: 'alan_adi', grup: 'opak-a', bagDurumu: 'oneri', etiket: 'Alan adı yenileme' }),
    ];
    const kopru = sahteKopru({ 'vade.liste': () => yanit(kalemler) });
    const { container } = ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: true });
    const kart = await screen.findByRole('rowgroup', { name: 'İlişkili vadeler · İlişkili vadeler 1' });
    expect(kart.querySelector('th[scope="rowgroup"]')?.getAttribute('colspan')).toBe('6');
    expect(within(kart).getByText('Önerilen bağ')).toBeTruthy();
    expect(within(kart).queryAllByRole('button')).toHaveLength(0);
    expect(container.innerHTML).not.toMatch(/opak-a|ornek|meanval/i);
  });
});

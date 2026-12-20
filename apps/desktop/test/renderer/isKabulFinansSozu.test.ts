// @vitest-environment jsdom
// Astra 15: dürüst finans sözü. Form: fiyat, taksit ve ödeme koşulları yerel kalır. Sohbet: tutarlar maskelenir
// ama serbest metne finans yazılmaz; sohbet kutusunun yanında kısa uyarı (yalnız yeni host'ta).
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import {
  FORM_BASLADI_METNI, FORM_BASLADI_SOZSUZ_METNI, SOHBET_FINANS_UYARISI,
} from '../../src/renderer/sekmeler/intakeYardimci.js';
import { durumYaniti, ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const DURUM = { hostVersion: '1.0.0', protocolVersion: 1, lastEventId: 0, kayitModu: false };

function kopruKur(yeniHost: boolean) {
  return sahteKopru({
    'ofis.durum': () => DURUM,
    ...(yeniHost ? { 'ofis.yetenekler': () => ({ intakeFinansYerel: true }) } : {}),
    'intake.baslat': () => durumYaniti('o-15'),
  });
}

describe('finans sözü metinleri', () => {
  it('form sözü yalnız formu kapsar: fiyat, taksit ve ödeme koşulları yerel kalır', () => {
    expect(FORM_BASLADI_METNI).toContain('fiyat, taksit ve ödeme koşulları yerel kalır');
    expect(FORM_BASLADI_METNI).toContain('hiçbir yapay zekâ sağlayıcısına gitmez');
    // Eski geniş söz ("fiyat ve taksitler ... gönderilmez") sohbeti de kapsıyormuş gibi okunuyordu.
    expect(FORM_BASLADI_METNI).not.toContain('fiyat ve taksitler');
    expect(FORM_BASLADI_SOZSUZ_METNI).not.toMatch(/yerel kalır|sağlayıcısına/);
  });

  it('sohbet uyarısı: tutarlar maskelenir, finans serbest metne yazılmaz, formdan girilir', () => {
    expect(SOHBET_FINANS_UYARISI).toContain('tutarlar maskelenir');
    expect(SOHBET_FINANS_UYARISI).toMatch(/finans bilgisi yazmayın/);
    expect(SOHBET_FINANS_UYARISI).toMatch(/formdan girin/);
    expect(SOHBET_FINANS_UYARISI).not.toMatch(/gönderilmez|gitmez/);
  });

  it('yeni host: uyarı sohbet kutusunun yanında, kutuya bağlı', async () => {
    ofisIle(createElement(IsKabul), { kopru: kopruKur(true) });
    const uyari = await screen.findByText(SOHBET_FINANS_UYARISI);
    const kutu = screen.getByLabelText('Mesajınız');
    expect(uyari.closest('form')).toBe(kutu.closest('form'));
    expect(kutu.getAttribute('aria-describedby')).toBe(uyari.id);
    fireEvent.click(screen.getByRole('button', { name: 'Formla başla' }));
    expect(await screen.findByText(FORM_BASLADI_METNI)).toBeTruthy();
  });

  it('eski host: sohbet kapalı, maskeleme sözü verilmez', async () => {
    const kopru = kopruKur(false);
    ofisIle(createElement(IsKabul), { kopru });
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'ofis.yetenekler')).toBe(true));
    await waitFor(() => expect((screen.getByLabelText('Mesajınız') as HTMLTextAreaElement).disabled).toBe(true));
    expect(screen.queryByText(SOHBET_FINANS_UYARISI)).toBeNull();
    expect(screen.getByLabelText('Mesajınız').hasAttribute('aria-describedby')).toBe(false);
  });
});

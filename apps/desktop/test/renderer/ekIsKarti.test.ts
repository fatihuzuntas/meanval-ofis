// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { paraMetni } from '../../src/renderer/ortak/bicim.js';
import { FiyatKartFormu, FiyatKartGovdesi } from '../../src/renderer/sekmeler/onay/FiyatKartlari.js';
afterEach(cleanup);
it('taksit toplamı uyuşmadan önizleme göndermez', () => {
  const gonder = vi.fn();
  render(createElement(FiyatKartFormu, { veri: { tur: 'teklif_taksidi', eylem: 'showcase_taksit', teklifId: '11111111-1111-4111-8111-111111111111', toplamKurus: 10000, paraBirimi: 'TRY' }, mesgul: false, gonder }));
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Vade'), { target: { value: '2027-01-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));
  expect(gonder).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('toplam');
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '100' } });
  fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_taksit', taksitler: [{ tutar: 10000, vade: '2027-01-01' }] });
});
it('değişen bedel için etiket ister', () => {
  const gonder = vi.fn();
  render(createElement(FiyatKartFormu, { veri: { tur: 'ek_is_fiyati', eylem: 'showcase_ek_is_teklifi', kararRef: 'fk-0123456789abcdef0123456789abcdef', ustTeklifId: null, katalogSurumu: 1, paraBirimi: 'TRY', satirlar: [], aciliyetKurus: null, asgariUygulandi: false, onerilenKurus: 10000, altKurus: 9000, ustKurus: 11000, emsalAdedi: 0, dayanak: 'yalniz_efor' }, mesgul: false, gonder }));
  fireEvent.change(screen.getByLabelText('Başlık'), { target: { value: 'Ek iş' } });
  fireEvent.click(screen.getByLabelText('Bedeli düzelt'));
  fireEvent.change(screen.getByLabelText('Bedel'), { target: { value: '150' } });
  fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));
  expect(gonder).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Düzeltme etiketi'), { target: { value: 'acil' } });
  fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_ek_is_teklifi', tutar: 15000, etiket: 'acil', baslik: 'Ek iş', gecerlilik: null, faturali: false });
});
it('satırda emsal medyanı kartın para birimiyle görünür', () => {
  render(createElement(FiyatKartGovdesi, { veri: { tur: 'ek_is_fiyati', eylem: 'showcase_ek_is_teklifi', kararRef: 'fk-0123456789abcdef0123456789abcdef', ustTeklifId: null, katalogSurumu: 1, paraBirimi: 'EUR', satirlar: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta', eforBandi: 'b5', birimKurus: 10_000, satirKurus: 10_000, altKurus: 9_000, ustKurus: 11_000, dayanak: 'emsalli', emsalAdedi: 3, emsalMedyaniKurus: 12_000 }], aciliyetKurus: null, asgariUygulandi: false, onerilenKurus: 10_000, altKurus: 9_000, ustKurus: 11_000, emsalAdedi: 3, dayanak: 'emsalli' } }));
  expect(screen.getByRole('listitem').textContent).toContain(`medyan ${paraMetni(12_000, 'EUR')}`);
});
it('faturalı işte KDV satırı onaylanacak net bedelden gösterilir; oran yoksa görünmez; seçim girdiye taşınır', () => {
  const gonder = vi.fn();
  const veri = { tur: 'ek_is_fiyati' as const, eylem: 'showcase_ek_is_teklifi' as const, kararRef: 'fk-0123456789abcdef0123456789abcdef', ustTeklifId: null, katalogSurumu: 1, paraBirimi: 'TRY' as const, satirlar: [], aciliyetKurus: null, asgariUygulandi: false, onerilenKurus: 100_000, altKurus: 90_000, ustKurus: 110_000, emsalAdedi: 0, dayanak: 'yalniz_efor' as const, kdvOraniBp: 2000 };
  render(createElement(FiyatKartFormu, { veri, mesgul: false, gonder }));
  expect(screen.queryByText(/\+KDV/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Faturalı iş'));
  expect(screen.getByText(/\+KDV/).textContent).toBe(`+KDV %20: ${paraMetni(20_000, 'TRY')} · Toplam: ${paraMetni(120_000, 'TRY')}`);
  fireEvent.change(screen.getByLabelText('Başlık'), { target: { value: 'Ek iş' } });
  fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));
  expect(gonder).toHaveBeenCalledWith(expect.objectContaining({ eylem: 'showcase_ek_is_teklifi', tutar: 100_000, faturali: true }));
  cleanup();
  render(createElement(FiyatKartFormu, { veri: { ...veri, kdvOraniBp: null }, mesgul: false, gonder }));
  fireEvent.click(screen.getByLabelText('Faturalı iş'));
  expect(screen.queryByText(/\+KDV/)).toBeNull();
});

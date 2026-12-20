// @vitest-environment jsdom
// Terminal ekranı: açık satır + görünür sayfa + bağlı Mac'te 2 sn yoklama, gelen ekranı gösterir, tuşları gönderir.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TerminalEkranYuku } from '@ofis/mobil-protokol';
import { AcilirSatir } from '../src/bilesenler/AcilirSatir.js';
import { BOS_ANLIK, type CepAnlik } from '../src/cekirdek/durum.js';
import { TerminalEkranDeposu } from '../src/cekirdek/terminalEkran.js';
import { EKRAN_YOKLAMA_MS, TerminalEkrani } from '../src/ekranlar/TerminalEkrani.js';

const ID = '12345678-1234-1234-1234-123456789abc';
const bagli: CepAnlik = { ...BOS_ANLIK, baglanti: 'canli', mac: { cevrimici: true, sonGorulme: 1 } };
let anlik: CepAnlik = bagli;
let ekran = new TerminalEkranDeposu();
const terminalEkranIste = vi.fn(async () => undefined);
const terminalTus = vi.fn(async () => 'tus1');
vi.mock('../src/bilesenler/CepBaglami.js', () => ({
  useAnlik: () => anlik, useIstemci: () => ({ ekran, terminalEkranIste, terminalTus }),
}));

const yuk = (satirlar: string[], zaman = 1): TerminalEkranYuku => ({ tur: 'terminal.ekran', modRev: 0, termId: ID, satirlar, sutun: 80, zaman });
let gorunurluk: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  anlik = bagli;
  ekran = new TerminalEkranDeposu();
  gorunurluk = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => gorunurluk);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  terminalEkranIste.mockClear();
  terminalTus.mockClear();
});

it('açılır satır kapalıyken istemez; açılınca hemen ve 2 sn\'de bir ister', () => {
  render(createElement(AcilirSatir, { kimlik: ID, ozet: null, baslik: 'Terminal', children: createElement(TerminalEkrani, { termId: ID }) }));
  vi.advanceTimersByTime(EKRAN_YOKLAMA_MS * 2);
  expect(terminalEkranIste).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Terminal/ }));
  expect(terminalEkranIste).toHaveBeenCalledTimes(1);
  expect(terminalEkranIste).toHaveBeenCalledWith(ID);
  vi.advanceTimersByTime(EKRAN_YOKLAMA_MS * 2);
  expect(terminalEkranIste).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole('button', { name: /Terminal/ }));
  vi.advanceTimersByTime(EKRAN_YOKLAMA_MS * 2);
  expect(terminalEkranIste).toHaveBeenCalledTimes(3);
});

it('sayfa gizlenince yoklama durur, görünür olunca sürer', () => {
  render(createElement(TerminalEkrani, { termId: ID }));
  expect(terminalEkranIste).toHaveBeenCalledTimes(1);
  gorunurluk = 'hidden';
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  vi.advanceTimersByTime(EKRAN_YOKLAMA_MS * 3);
  expect(terminalEkranIste).toHaveBeenCalledTimes(1);
  gorunurluk = 'visible';
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(terminalEkranIste).toHaveBeenCalledTimes(2);
});

it('Mac bağlı değilse istemez, tuşlar kapalı', () => {
  anlik = { ...bagli, mac: { cevrimici: false, sonGorulme: 1 } };
  render(createElement(TerminalEkrani, { termId: ID }));
  vi.advanceTimersByTime(EKRAN_YOKLAMA_MS * 2);
  expect(terminalEkranIste).not.toHaveBeenCalled();
  expect(screen.getByText(/Mac bağlı değil/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Enter' }) as HTMLButtonElement).disabled).toBe(true);
});

it('gelen ekranı düz metin gösterir; eski ekran yenisini ezmez', () => {
  render(createElement(TerminalEkrani, { termId: ID }));
  expect(screen.getByLabelText('Terminal çıktısı').textContent).toBe('Ekran yükleniyor…');
  act(() => { ekran.yaz(yuk(['Do you trust this folder?', '❯ 1. Yes'], 5)); });
  expect(screen.getByLabelText('Terminal çıktısı').textContent).toBe('Do you trust this folder?\n❯ 1. Yes');
  act(() => { ekran.yaz(yuk(['eski'], 4)); });
  expect(screen.getByLabelText('Terminal çıktısı').textContent).toContain('trust');
  act(() => { ekran.yaz({ ...yuk(['başka'], 9), termId: '22222222-2222-4222-8222-222222222222' }); });
  expect(screen.getByLabelText('Terminal çıktısı').textContent).toContain('trust');
  act(() => { ekran.temizle(); });
  expect(screen.getByLabelText('Terminal çıktısı').textContent).toBe('Ekran yükleniyor…');
});

it('tuş düğmeleri ≥ 40px hedefle doğru tuşu gönderir, ardından ekranı erken ister', async () => {
  render(createElement(TerminalEkrani, { termId: ID }));
  const dugmeler = screen.getAllByRole('button');
  expect(dugmeler.map((d) => d.getAttribute('aria-label') ?? d.textContent))
    .toEqual(['Yukarı', 'Aşağı', 'Sol', 'Sağ', 'Enter', 'Esc', 'Tab', '1', '2', '3', 'Ctrl-C']);
  for (const d of dugmeler) expect(d.className).toContain('c-dugme');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Aşağı' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ctrl-C' })); });
  expect(terminalTus.mock.calls).toEqual([[ID, 'asagi'], [ID, '1'], [ID, 'ctrl-c']]);
  terminalEkranIste.mockClear();
  vi.advanceTimersByTime(500);
  expect(terminalEkranIste).toHaveBeenCalledTimes(3);
});

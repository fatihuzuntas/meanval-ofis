// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TerminalIsi } from '@ofis/mobil-protokol';
import { BOS_ANLIK, type CepAnlik, type IslemKaydi } from '../src/cekirdek/durum.js';
import { TerminalEkranDeposu } from '../src/cekirdek/terminalEkran.js';
import { TerminalSatirlari } from '../src/ekranlar/TerminalSatirlari.js';

let anlik: CepAnlik = BOS_ANLIK;
const masaYanitla = vi.fn<(gorev: string, metin?: string) => Promise<string>>(async () => 'i1');
const isDurdur = vi.fn<(gorev: string, metin?: string) => Promise<string>>(async () => 'i2');
const ekran = new TerminalEkranDeposu();
vi.mock('../src/bilesenler/CepBaglami.js', () => ({
  useAnlik: () => anlik, useSimdi: () => Date.now(),
  useIstemci: () => ({ masaYanitla, isDurdur, ekran, terminalEkranIste: vi.fn(async () => undefined), terminalTus: vi.fn(), terminalKapat: vi.fn() }),
}));

const ID = '12345678-1234-1234-1234-123456789abc';
const terminal = (ek: Partial<TerminalIsi> = {}): TerminalIsi => ({
  termId: ID, durum: 'yanitBekliyor', gizli: false, hedefTur: 'proje', projeId: 'ofis',
  uzaktan: true, olusturuldu: 1, guncellendi: 2, ...ek,
});
function kur(t: TerminalIsi, islemler: Record<string, IslemKaydi> = {}, yanitlar: CepAnlik['masa']['yanitlar'] = {}): void {
  anlik = { ...BOS_ANLIK, islemler, kayit: { acik: false, sonKapali: null },
    masa: { ...BOS_ANLIK.masa, yanitlar, liste: { tur: 'is.liste', modRev: 0, rev: 1, isler: [], terminaller: [t] } } };
}
const islem = (durum: IslemKaydi['durum']): Record<string, IslemKaydi> => ({ i1: { tur: 'is.yanitla', durum, zaman: 1 } });
const kutu = (): HTMLTextAreaElement => screen.getByLabelText('Yanıt yaz');
beforeEach(() => { masaYanitla.mockClear(); isDurdur.mockClear(); });
afterEach(() => cleanup());

it('Yanıtla masaYanitla çağırır ve kutuyu boşaltır', async () => {
  kur(terminal());
  render(createElement(TerminalSatirlari));
  fireEvent.change(kutu(), { target: { value: 'Merhaba' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  expect(masaYanitla).toHaveBeenCalledExactlyOnceWith(ID, 'Merhaba');
  expect(kutu().value).toBe('');
});

it.each(['ret', 'suresi_doldu'] as const)('%s olunca metin geri konur, uyarı kalıcıdır, ikinci kez geri konmaz', async (durum) => {
  kur(terminal());
  const cizim = render(createElement(TerminalSatirlari));
  fireEvent.change(kutu(), { target: { value: 'Merhaba' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  kur(terminal(), islem(durum));
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(kutu().value).toBe('Merhaba');
  expect(screen.getByText(/Mesaj iletilemedi/).getAttribute('role')).toBe('alert');
  expect(screen.getByText(/Metin kutuya geri kondu/)).toBeTruthy();
  fireEvent.change(kutu(), { target: { value: '' } });
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(kutu().value).toBe('');
  expect(screen.getByText(/Mesaj iletilemedi/)).toBeTruthy();
});

it('belirsizde metin geri konmaz; Mac yazmış olabilir uyarısı çıkar ve kapatılabilir', async () => {
  kur(terminal());
  const cizim = render(createElement(TerminalSatirlari));
  fireEvent.change(kutu(), { target: { value: 'Merhaba' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  kur(terminal(), islem('belirsiz'));
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(kutu().value).toBe('');
  expect(screen.queryByText(/Mesaj iletilemedi/)).toBeNull();
  expect(screen.getByText(/Mac mesajı yazmış olabilir/).getAttribute('role')).toBe('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Uyarıları kapat' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('ikinci gönderim ilkinin ret takibini düşürmez; ilki reddedilince onun metni geri konur', async () => {
  kur(terminal());
  const cizim = render(createElement(TerminalSatirlari));
  masaYanitla.mockImplementationOnce(async () => 'i1').mockImplementationOnce(async () => 'i4');
  fireEvent.change(kutu(), { target: { value: 'Birinci' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  fireEvent.change(kutu(), { target: { value: 'İkinci' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  expect(kutu().value).toBe('');
  kur(terminal(), { i1: { tur: 'is.yanitla', durum: 'ret', zaman: 1 }, i4: { tur: 'is.yanitla', durum: 'rolede', zaman: 2 } });
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(kutu().value).toBe('Birinci');
  kur(terminal(), { i1: { tur: 'is.yanitla', durum: 'ret', zaman: 1 }, i4: { tur: 'is.yanitla', durum: 'ret', zaman: 2 } });
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  // Kutu dolu: ikinci metin üzerine yazılmaz, uyarıda gösterilir.
  expect(kutu().value).toBe('Birinci');
  expect(screen.getByText(/Kutu dolu olduğu için geri konmadı: İkinci/)).toBeTruthy();
});

it('ret sonrası yeniden gönderim başarılı olursa uyarı kalkar, yeni işlemin durumu eski uyarıya yazılmaz', async () => {
  kur(terminal());
  const cizim = render(createElement(TerminalSatirlari));
  fireEvent.change(kutu(), { target: { value: 'Merhaba' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  kur(terminal(), islem('ret'));
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(kutu().value).toBe('Merhaba');
  masaYanitla.mockImplementationOnce(async () => 'i3');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  expect(masaYanitla).toHaveBeenLastCalledWith(ID, 'Merhaba');
  kur(terminal(), { ...islem('ret'), i3: { tur: 'is.yanitla', durum: 'tamam', zaman: 2 } });
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(screen.queryByText(/Mesaj iletilemedi/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Yanıt: Mac aldı')).toBeTruthy();
  expect(kutu().value).toBe('');
});

it('kutuya yeni metin yazılmışsa üzerine yazılmaz', async () => {
  kur(terminal());
  const cizim = render(createElement(TerminalSatirlari));
  fireEvent.change(kutu(), { target: { value: 'Birinci' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yanıtla/ })); });
  fireEvent.change(kutu(), { target: { value: 'Yeni' } });
  kur(terminal(), islem('ret'));
  await act(async () => { cizim.rerender(createElement(TerminalSatirlari)); });
  expect(kutu().value).toBe('Yeni');
  expect(screen.getByText(/Mesaj iletilemedi/).textContent).not.toContain('geri kondu');
});

it('Kes ve gönder yalnız çalışıyor durumunda ve metin doluyken görünür; iki adımlı', async () => {
  vi.useFakeTimers();
  try {
    kur(terminal({ durum: 'yanitBekliyor' }));
    const cizim = render(createElement(TerminalSatirlari));
    fireEvent.change(kutu(), { target: { value: 'Dur' } });
    expect(screen.queryByRole('button', { name: /Kes ve gönder/ })).toBeNull();
    kur(terminal({ durum: 'calisiyor' }));
    cizim.rerender(createElement(TerminalSatirlari));
    fireEvent.change(kutu(), { target: { value: '' } });
    expect(screen.queryByRole('button', { name: /Kes ve gönder/ })).toBeNull();
    fireEvent.change(kutu(), { target: { value: 'Dur' } });
    fireEvent.click(screen.getByRole('button', { name: /^Kes ve gönder$/ }));
    expect(isDurdur).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(4000); });
    fireEvent.click(screen.getByRole('button', { name: /^Kes ve gönder$/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Emin misin\? Kes ve gönder/ })); });
    expect(isDurdur).toHaveBeenCalledExactlyOnceWith(ID, 'Dur');
    expect(kutu().value).toBe('');
  } finally {
    vi.useRealTimers();
  }
});

it("yerel 'Sen:' kaydı listelenir, boş metin (gizli) görünür", () => {
  kur(terminal(), {}, { [ID]: [{ islemId: 'a', metin: 'Selam', zaman: 1 }, { islemId: 'b', metin: '', zaman: 2 }] });
  render(createElement(TerminalSatirlari));
  const liste = screen.getByRole('list', { name: 'Gönderdiklerin' });
  expect(liste.textContent).toContain('Sen: Selam');
  expect(liste.textContent).toContain('Sen: (gizli)');
});

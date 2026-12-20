// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act, createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TerminalIsi } from '@ofis/mobil-protokol';
import { BOS_ANLIK, type CepAnlik } from '../src/cekirdek/durum.js';
import { TerminalEkranDeposu } from '../src/cekirdek/terminalEkran.js';
import { TerminalSatirlari } from '../src/ekranlar/TerminalSatirlari.js';

let anlik: CepAnlik = BOS_ANLIK;
const masaYanitla = vi.fn(async () => 'i1');
const isDurdur = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'i2');
const ekran = new TerminalEkranDeposu();
const terminalEkranIste = vi.fn(async () => undefined);
const terminalKapat = vi.fn(async () => 'k1');
vi.mock('../src/bilesenler/CepBaglami.js', () => ({
  useAnlik: () => anlik, useSimdi: () => Date.now(),
  useIstemci: () => ({ masaYanitla, isDurdur, ekran, terminalEkranIste, terminalTus: vi.fn(), terminalKapat }),
}));

const ID = '12345678-1234-1234-1234-123456789abc';
const terminal = (ek: Partial<TerminalIsi> = {}): TerminalIsi => ({
  termId: ID, durum: 'calisiyor', gizli: false, hedefTur: 'proje', projeId: 'ofis',
  uzaktan: true, olusturuldu: 1, guncellendi: 2, ...ek,
});
function kur(t?: TerminalIsi, kayit = false): void {
  anlik = { ...BOS_ANLIK, kayit: { acik: kayit, sonKapali: null },
    projeler: { tur: 'proje.liste', modRev: 0, rev: 1, calisanlar: [], projeler: [{ id: 'ofis', ad: 'Meanval Ofis', durum: 'aktif', profiller: [] }] },
    masa: { ...BOS_ANLIK.masa, liste: { tur: 'is.liste', modRev: 0, rev: 1, isler: [], ...(t === undefined ? {} : { terminaller: [t] }) } } };
}
afterEach(() => cleanup());
/** Kapalı satırları açar (negatif denetimler kapalı satırda boşuna geçmesin). */
const ac = (): void => { screen.queryAllByRole('button', { expanded: false }).forEach((d) => fireEvent.click(d)); };

it.each([
  ['calisiyor', 'Çalışıyor'], ['yanitBekliyor', 'Yanıt bekliyor'], ['onayBekliyor', 'Onay bekliyor'], ['bitti', 'Bitti'], ['kesildi', 'Kesildi'],
] as const)('%s rozetini gösterir', (durum, etiket) => {
  kur(terminal({ durum, uzaktan: false }));
  render(createElement(TerminalSatirlari));
  expect(screen.getByText(etiket)).toBeTruthy();
});

it('proje adını çözer, sabit ve güvenli bağlantıyı ve vurguyu gösterir', () => {
  kur(terminal());
  const { container } = render(createElement(TerminalSatirlari, { vurgu: ID }));
  expect(screen.getByText('Terminal · Meanval Ofis')).toBeTruthy();
  const bag = screen.getByRole('link', { name: "Claude'da aç" });
  expect(bag.getAttribute('href')).toBe('https://claude.ai/code');
  expect(bag.getAttribute('rel')).toBe('noopener noreferrer');
  expect(bag.getAttribute('target')).toBe('_blank');
  expect(container.querySelector(`[data-term-id="${ID}"]`)?.getAttribute('data-odak')).toBe('evet');
});

it('kişisel ve gizli başlıkları çizer; gizli satır hedef ve bağlantı göstermez', () => {
  kur(terminal({ hedefTur: 'kisisel', projeId: undefined }));
  const cizim = render(createElement(TerminalSatirlari));
  expect(screen.getByText('Kişisel terminal')).toBeTruthy();
  kur(terminal({ gizli: true }));
  cizim.rerender(createElement(TerminalSatirlari));
  expect(screen.getByText('Terminal (içerik gizli)')).toBeTruthy();
  expect(screen.queryByText(/Meanval Ofis/)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it.each([
  [terminal({ uzaktan: false }), false], [terminal({ durum: 'bitti' }), false],
  [terminal({ durum: 'kesildi' }), false], [terminal(), true],
] as const)('uzaktan erişim uygun değilse bağlantı göstermez', (t, kayit) => {
  kur(t, kayit);
  render(createElement(TerminalSatirlari));
  ac();
  expect(screen.queryByRole('link')).toBeNull();
});

it('uzaktan olmayan onay için Mac şeridini gösterir', () => {
  kur(terminal({ durum: 'onayBekliyor', uzaktan: false }));
  render(createElement(TerminalSatirlari));
  expect(screen.getByText("Onay Mac'teki terminalde bekliyor.")).toBeTruthy();
});

it('uzaktan onay bekleyen canlı terminalde bağlantıyı gösterir', () => {
  kur(terminal({ durum: 'onayBekliyor' }));
  render(createElement(TerminalSatirlari));
  expect(screen.getByRole('link', { name: "Claude'da aç" })).toBeTruthy();
});

it('terminal yoksa boş döner, varsa Terminaller bölümü çizilir', () => {
  kur();
  const cizim = render(createElement(TerminalSatirlari));
  expect(cizim.container.innerHTML).toBe('');
  cizim.unmount();
  kur(terminal());
  render(createElement(TerminalSatirlari));
  expect(screen.getByRole('region', { name: 'Terminaller' })).toBeTruthy();
});

const ADRES = 'https://claude.ai/code/session_abcdEFGH12345678';

it('satır varsayılan kapalı, düğmeyle açılır; bekleyen terminal açık gelir', () => {
  kur(terminal());
  render(createElement(TerminalSatirlari));
  const dugme = screen.getByRole('button', { name: /Terminal · Meanval Ofis/ });
  expect(dugme.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(dugme);
  expect(dugme.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('link', { name: "Claude'da aç" })).toBeTruthy();
  cleanup();
  kur(terminal({ durum: 'yanitBekliyor' }));
  render(createElement(TerminalSatirlari));
  expect(screen.getByRole('button', { name: /Terminal · Meanval Ofis/ }).getAttribute('aria-expanded')).toBe('true');
});

it('adres varsa bağlantı doğrudan oturuma gider, yoksa eski sabit adres', () => {
  kur(terminal({ adres: ADRES }));
  const cizim = render(createElement(TerminalSatirlari));
  ac();
  expect(screen.getByRole('link', { name: "Claude'da aç" }).getAttribute('href')).toBe(ADRES);
  kur(terminal());
  cizim.rerender(createElement(TerminalSatirlari));
  expect(screen.getByRole('link', { name: "Claude'da aç" }).getAttribute('href')).toBe('https://claude.ai/code');
});

it('gizli satırda Yanıtla, Durdur ve bağlantı yok', () => {
  kur(terminal({ gizli: true, durum: 'yanitBekliyor', adres: undefined }));
  render(createElement(TerminalSatirlari));
  ac();
  expect(screen.queryByRole('button', { name: /Yanıtla/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Durdur/ })).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it('PIN oturumu yokken de Yanıtla formu ve canlıda Durdur görünür', () => {
  kur(terminal({ durum: 'yanitBekliyor' }));
  render(createElement(TerminalSatirlari));
  expect(screen.queryByText(/PIN oturumu gerekir/)).toBeNull();
  expect(screen.getByRole('button', { name: /Yanıtla/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Durdur/ })).toBeTruthy();
});

it('bitmiş satırda Durdur yok', () => {
  kur(terminal({ durum: 'bitti' }));
  render(createElement(TerminalSatirlari));
  ac();
  expect(screen.queryByRole('button', { name: /Durdur/ })).toBeNull();
});

it('canlı, gizli olmayan satırda terminal ekranı var; bitmiş, gizli ve kayıt modunda yok', () => {
  kur(terminal());
  const cizim = render(createElement(TerminalSatirlari));
  ac();
  expect(screen.getByRole('region', { name: 'Terminal ekranı' })).toBeTruthy();
  for (const [t, kayit] of [[terminal({ durum: 'bitti' }), false], [terminal({ gizli: true }), false], [terminal(), true]] as const) {
    kur(t, kayit);
    cizim.rerender(createElement(TerminalSatirlari));
    expect(screen.queryByRole('region', { name: 'Terminal ekranı', hidden: true })).toBeNull();
  }
});

it('Sonlandır iki adımlı: ilk dokunuş onay ister, 4 sn sonra geri döner, ikinci dokunuş gönderir; confirm() yok', async () => {
  vi.useFakeTimers();
  const confirm = vi.spyOn(window, 'confirm');
  try {
    kur(terminal());
    render(createElement(TerminalSatirlari));
    ac();
    fireEvent.click(screen.getByRole('button', { name: /^Sonlandır$/ }));
    expect(screen.getByRole('button', { name: /Emin misin\? Sonlandır/ })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByRole('button', { name: /^Sonlandır$/ })).toBeTruthy();
    expect(terminalKapat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Sonlandır$/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Emin misin/ })); });
    expect(terminalKapat).toHaveBeenCalledExactlyOnceWith(ID);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByText('Sonlandırılan oturum Yanıtla ile kaldığı yerden sürer.')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('bitmiş, gizli satırda ve kayıt modunda Sonlandır yok; bitmişte sürdürme notu', () => {
  kur(terminal({ durum: 'bitti' }));
  const cizim = render(createElement(TerminalSatirlari));
  ac();
  expect(screen.queryByRole('button', { name: /Sonlandır/ })).toBeNull();
  expect(screen.getByText('Bu oturum Yanıtla ile kaldığı yerden sürer.')).toBeTruthy();
  for (const [t, kayit] of [[terminal({ gizli: true }), false], [terminal(), true]] as const) {
    kur(t, kayit);
    cizim.rerender(createElement(TerminalSatirlari));
    expect(screen.queryByRole('button', { name: /Sonlandır/, hidden: true })).toBeNull();
  }
});

it('Döngüde rozeti ve meşgul durum satırları', () => {
  const simdi = Date.now();
  kur(terminal({ dongu: true, sirada: 2, acikArac: { ad: 'Bash', baslangic: simdi - 40 * 60_000 } }));
  render(createElement(TerminalSatirlari));
  expect(screen.getByText('Döngüde')).toBeTruthy();
  expect(screen.getByText("Bash 40 dk'dır sürüyor")).toBeTruthy();
  expect(screen.getByText('Claude meşgul · mesajın sırada (2)')).toBeTruthy();
});

it('teslimSorunu kalıcı uyarı verir', () => {
  kur(terminal({ durum: 'yanitBekliyor', teslimSorunu: true }));
  render(createElement(TerminalSatirlari));
  expect(screen.getByRole('alert').textContent).toContain('Claude mesajı almadı, ekrana bak.');
});

it('Kes ve işlet yalnız koşulda; iki adımlı, metinsiz ve gördüğü tur koşuluyla isDurdur çağırır', async () => {
  vi.useFakeTimers();
  isDurdur.mockClear();
  try {
    kur(terminal({ sirada: 1 }));
    const cizim = render(createElement(TerminalSatirlari));
    expect(screen.queryByRole('button', { name: /Kes ve işlet/ })).toBeNull();
    kur(terminal({ sirada: 1, dongu: true }));
    cizim.rerender(createElement(TerminalSatirlari));
    fireEvent.click(screen.getByRole('button', { name: /^Kes ve işlet$/ }));
    expect(isDurdur).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByRole('button', { name: /^Kes ve işlet$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Kes ve işlet$/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Emin misin\? Kes ve işlet/ })); });
    expect(isDurdur).toHaveBeenCalledExactlyOnceWith(ID, undefined, { dongu: true });
  } finally {
    vi.useRealTimers();
  }
});

it('kayıt modunda Kes ve işlet yok', () => {
  kur(terminal({ sirada: 1, dongu: true }), true);
  render(createElement(TerminalSatirlari));
  ac();
  expect(screen.queryByRole('button', { name: /Kes ve işlet/, hidden: true })).toBeNull();
});

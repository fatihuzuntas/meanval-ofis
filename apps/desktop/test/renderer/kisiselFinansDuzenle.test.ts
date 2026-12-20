// @vitest-environment jsdom
// Kişisel finans: defter satırını düzenleme (aynı id ile tek kaydet), vazgeç, hata, net toplam, kategori datalist.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici } from './yardimci.js';

// Fikstür Kasım 2026'da; ekran açılışta İstanbul'un bu ayını gösterir, saat sabitlenmezse ay dönünce satırlar süzülür.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-15T09:00:00Z')); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const zarf = (deger: unknown) => ({ sinif: 'finans', deger });
const BILL = '33333333-3333-4333-8333-333333333333';
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const satirlar = [
  { id: ID1, tarih: '2026-11-03', yon: 'gider', tutarKurus: 25000, paraBirimi: 'TRY', odeyenKurum: 'Meanval', kategori: 'Market', karsiTaraf: 'Bim', not: 'haftalık', billId: BILL },
  { id: ID2, tarih: '2026-11-05', yon: 'gelir', tutarKurus: 10000, paraBirimi: 'TRY', odeyenKurum: null, kategori: 'Maaş', karsiTaraf: null, not: null, billId: null },
];
const temel: Record<string, Isleyici> = {
  'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
  'kfinans.liste': () => zarf(satirlar),
  'kfinans.toplam': () => zarf([{ paraBirimi: 'TRY', gelir: 10000, gider: 25000 }]),
  'kfinans.rapor': () => zarf({ ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 2, paraBirimleri: [] }),
  'kfinans.kaydet': () => zarf({ id: ID1 }),
};
const say = (k: ReturnType<typeof sahteKopru>, m: string) => k.cagrilar.filter((c) => c.method === m).length;

async function ac(ek: Record<string, Isleyici> = {}) {
  const kopru = sahteKopru({ ...temel, ...ek });
  ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('tab', { name: 'Finans' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Market hareketini düzenle' }));
  const form = await screen.findByRole('region', { name: 'Hareketi düzenle' });
  return { kopru, form };
}

it('Düzenle satırın alanlarıyla dolu form açar', async () => {
  const { form } = await ac();
  expect((within(form).getByLabelText('Tarih:') as HTMLInputElement).value).toBe('2026-11-03');
  expect((within(form).getByLabelText('Tutar:') as HTMLInputElement).value).toBe('250');
  expect((within(form).getByLabelText('Kategori:') as HTMLInputElement).value).toBe('Market');
  expect((within(form).getByLabelText('Karşı taraf:') as HTMLInputElement).value).toBe('Bim');
  expect((within(form).getByLabelText('Ödeyen kurum:') as HTMLInputElement).value).toBe('Meanval');
  expect((within(form).getByLabelText('Not:') as HTMLInputElement).value).toBe('haftalık');
});

it('yalnız tutar değişince tek kaydet: aynı id, tarih, billId; sonra yenilenir ve ekleme formuna döner', async () => {
  const { kopru, form } = await ac();
  const l0 = say(kopru, 'kfinans.liste');
  fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '300,50' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
  await screen.findByRole('region', { name: 'Hareket ekle' });
  const kayitlar = kopru.cagrilar.filter((c) => c.method === 'kfinans.kaydet');
  expect(kayitlar).toHaveLength(1);
  expect(kayitlar[0]?.params).toMatchObject({ id: ID1, tarih: '2026-11-03', billId: BILL, tutarKurus: 30050 });
  await waitFor(() => expect(say(kopru, 'kfinans.liste')).toBeGreaterThan(l0));
  expect(say(kopru, 'kfinans.toplam')).toBeGreaterThan(1);
  expect(say(kopru, 'kfinans.rapor')).toBeGreaterThan(1);
});

it('Vazgeç yazma yapmadan ekleme formuna döner', async () => {
  const { kopru, form } = await ac();
  fireEvent.click(within(form).getByRole('button', { name: 'Vazgeç' }));
  await screen.findByRole('region', { name: 'Hareket ekle' });
  expect(say(kopru, 'kfinans.kaydet')).toBe(0);
});

it('kayıt hatasında alert görünür ve girilen tutar kalır', async () => {
  const { form } = await ac({ 'kfinans.kaydet': () => { throw new SahteHata('hata', 'Yazılamadı'); } });
  fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '77' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
  await within(form).findByRole('alert');
  expect((within(form).getByLabelText('Tutar:') as HTMLInputElement).value).toBe('77');
});

it('toplam kartında net işaretli görünür', async () => {
  await ac();
  const kart = screen.getByRole('region', { name: 'Dönem toplamı' });
  expect(kart.textContent).toMatch(/net −/);
});

it('kategori datalist dönemdeki kategorileri içerir', async () => {
  const { form } = await ac();
  const girdi = within(form).getByLabelText('Kategori:');
  const liste = document.getElementById(girdi.getAttribute('list') ?? '');
  expect([...(liste?.querySelectorAll('option') ?? [])].map((o) => o.value).sort()).toEqual(['Market', 'Maaş'].sort((a, b) => a.localeCompare(b, 'tr')));
});

it('Düzenle formu görünür alana getirir ve odağı tutara taşır', async () => {
  const kaydir = vi.fn();
  const eski = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = kaydir;
  try {
    const { form } = await ac();
    expect(kaydir).toHaveBeenCalled();
    expect(document.activeElement).toBe(within(form).getByLabelText('Tutar:'));
  } finally {
    HTMLElement.prototype.scrollIntoView = eski;
  }
});

it('A kaydı sürerken B düzenlemeye açılırsa A’nın yanıtı B formunu kapatmaz', async () => {
  let coz: (v: unknown) => void = () => undefined;
  const { form } = await ac({ 'kfinans.kaydet': () => new Promise((r) => { coz = r; }) });
  fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
  fireEvent.click(screen.getByRole('button', { name: 'Maaş hareketini düzenle' }));
  const b = await screen.findByRole('region', { name: 'Hareketi düzenle' });
  fireEvent.change(within(b).getByLabelText('Not:'), { target: { value: 'yazılan not' } });
  await act(async () => { coz(zarf({ id: ID1 })); });
  const sonra = screen.getByRole('region', { name: 'Hareketi düzenle' });
  expect((within(sonra).getByLabelText('Kategori:') as HTMLInputElement).value).toBe('Maaş');
  expect((within(sonra).getByLabelText('Not:') as HTMLInputElement).value).toBe('yazılan not');
});

it('yön/kategori seçimi süzer, Tümü geri döner, ay değişince sıfırlanır; RPC sayısı sabit', async () => {
  const kopru = sahteKopru(temel);
  ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('tab', { name: 'Finans' }));
  await screen.findByRole('button', { name: 'Market hareketini düzenle' });
  const toplamMetni = screen.getByRole('region', { name: 'Dönem toplamı' }).textContent;
  const rpc0 = kopru.cagrilar.length;
  const yon = screen.getByLabelText('Yöne göre:') as HTMLSelectElement;
  const kat = screen.getByLabelText('Kategoriye göre:') as HTMLSelectElement;
  fireEvent.change(yon, { target: { value: 'gelir' } });
  expect(screen.queryByRole('button', { name: 'Market hareketini düzenle' })).toBeNull();
  expect(screen.getByText(/1 kayıt gösteriliyor/)).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Süzülen kayıtların toplamı' }).textContent).toMatch(/gelir .*100.* · gider .*0.* · net \+/);
  fireEvent.change(kat, { target: { value: 'Market' } });
  expect(screen.getByText('Eşleşen yok.')).toBeTruthy();
  fireEvent.change(yon, { target: { value: 'hepsi' } });
  expect(screen.getByRole('button', { name: 'Market hareketini düzenle' })).toBeTruthy();
  fireEvent.change(kat, { target: { value: '' } });
  expect(screen.getByRole('button', { name: 'Maaş hareketini düzenle' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Dönem toplamı' }).textContent).toBe(toplamMetni);
  expect(kopru.cagrilar.length).toBe(rpc0);
  fireEvent.change(kat, { target: { value: 'Maaş' } });
  fireEvent.change(yon, { target: { value: 'gider' } });
  fireEvent.change(screen.getByLabelText('Dönem:'), { target: { value: '2026-10' } });
  await waitFor(() => expect((screen.getByLabelText('Yöne göre:') as HTMLSelectElement).value).toBe('hepsi'));
  expect((screen.getByLabelText('Kategoriye göre:') as HTMLSelectElement).value).toBe('');
});

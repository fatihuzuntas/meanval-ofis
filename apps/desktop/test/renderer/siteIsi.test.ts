// @vitest-environment jsdom
// Yeni site işi: İş Kabul'de "Yeni site" `siteIsi.kartAc`'a gider (müşteri backend'i ön seçilir); site fiyat kartında
// bedel boş başlar ve zorunludur, "Öneriyi kullan" doldurur, faturalı işte KDV satırı görünür.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { SiteFiyatVerisi } from '@ofis/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { paraMetni } from '../../src/renderer/ortak/bicim.js';
import { EkIsModu } from '../../src/renderer/sekmeler/ekis/EkIsModu.js';
import { FiyatKartFormu, FiyatKartGovdesi } from '../../src/renderer/sekmeler/onay/FiyatKartlari.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);

const A = '11111111-1111-4111-8111-111111111111';
const musteri = {
  id: A, ad: 'Alfa', sirket: null, crmDurumu: 'aktif', iliski: 'dogrudan', arsivli: false, kaynaktaSilindi: false, hizmetAdedi: 0,
  sahiplikBelirsizAdedi: 0, sonrakiYenileme: null, gecikmisOdemeAdedi: 0,
  acikAlacak: { TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 },
};
const site: SiteFiyatVerisi = {
  tur: 'site_fiyati', eylem: 'site_fiyat_onayi', kararRef: `sk-${'a'.repeat(32)}`, etiket: 'Kurumsal site', backend: 'var', katalogSurumu: 1,
  paraBirimi: 'TRY', bantAltKurus: 3_000_000, bantUstKurus: 8_000_000, onerilenKurus: 8_000_000, dayanak: 'bant_tavani', saatlikKurus: 70_000,
  eforKurus: 9_800_000, eforAltDk: 8400, eforUstDk: 8400, satirlar: [], eksikEforSatirlari: [], kdvOraniBp: 2000,
};

it('"Yeni site" seçimi siteIsi.kartAc çağırır; müşterinin backend bilgisi ön seçilir; kart Onay kutusunda açılır', async () => {
  const kopru = sahteKopru({
    'musteri.liste': () => ({ gizli: false, durum: 'guncel', kesitAt: null, cekildiAt: null, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [musteri] }),
    'musteri.yerel': () => ({ gizli: false, backend: 'var', backendKaynagi: 'elle', odeyecekler: [] }),
    'siteIsi.kartAc': () => ({ tur: 'kart', oneriId: 7 }),
  });
  const onayAc = vi.fn();
  ofisIle(createElement(EkIsModu, { onayAc, tarifeAc: () => undefined }), { kopru });
  fireEvent.click(screen.getByLabelText('Yeni site'));
  const secim = await screen.findByLabelText('Müşteri (isteğe bağlı)') as HTMLSelectElement;
  await waitFor(() => expect(secim.options).toHaveLength(2));
  fireEvent.change(secim, { target: { value: A } });
  await waitFor(() => expect((screen.getByLabelText('Var') as HTMLInputElement).checked).toBe(true));
  fireEvent.change(screen.getByLabelText('İş adı'), { target: { value: ' Kurumsal site ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Site fiyat kartı aç' }));
  await waitFor(() => expect(onayAc).toHaveBeenCalledWith(7));
  expect(kopru.cagrilar.find((c) => c.method === 'siteIsi.kartAc')?.params)
    .toEqual({ musteriId: A, etiket: 'Kurumsal site', backend: 'var', kaynak: 'form', kalemler: [] });
  expect(kopru.cagrilar.some((c) => c.method === 'ekIs.kartAc' || c.method === 'ekIs.kapsam')).toBe(false);
});

it('site kartı: bant, öneri, dayanak ve tavan uyarısı görünür', () => {
  render(createElement(FiyatKartGovdesi, { veri: site }));
  expect(screen.getByText(/Bant:/).textContent).toContain(`${paraMetni(3_000_000, 'TRY')} – ${paraMetni(8_000_000, 'TRY')}`);
  expect(screen.getByText('Bant tavanı')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Kapsam bandı aşıyor');
});

const listeYaniti = () => ({ gizli: false, durum: 'guncel', kesitAt: null, cekildiAt: null, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [musteri] });
const YEREL = "Yalnız yerel onay (Showcase'e yazılmaz)";

it('site kartı formu: bedel girilmeden önizlenmez; "Öneriyi kullan" ve faturalı işte KDV satırı; müşterisiz yalnız yerel onay', () => {
  const gonder = vi.fn();
  ofisIle(createElement(FiyatKartFormu, { veri: site, mesgul: false, gonder }), { kopru: sahteKopru({ 'musteri.liste': listeYaniti }) });
  expect((screen.getByLabelText('Bedel (KDV hariç)') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: YEREL }));
  expect(gonder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Öneriyi kullan' }));
  fireEvent.click(screen.getByLabelText('Faturalı iş'));
  expect(screen.getByText(/\+KDV/).textContent).toBe(`+KDV %20: ${paraMetni(1_600_000, 'TRY')} · Toplam: ${paraMetni(9_600_000, 'TRY')}`);
  fireEvent.click(screen.getByRole('button', { name: YEREL }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'site_fiyat_onayi', tutar: 8_000_000, faturali: true });
});

it('müşterili site kartı: kilitli müşteri (iş adı olmadan), başlık varsayılanı iş adı, "Showcase\'e ana teklif yaz"', () => {
  const gonder = vi.fn();
  ofisIle(createElement(FiyatKartFormu, { veri: site, mesgul: false, gonder, musteriId: A, musteriAdi: 'Alfa · Kurumsal site' }), { kopru: sahteKopru({}) });
  expect(screen.queryByLabelText(/^Müşteri/)).toBeNull();
  expect(screen.getByText('Alfa')).toBeTruthy();
  expect((screen.getByLabelText('Teklif başlığı') as HTMLInputElement).value).toBe('Kurumsal site');
  fireEvent.click(screen.getByRole('button', { name: 'Öneriyi kullan' }));
  fireEvent.change(screen.getByLabelText('Geçerlilik (isteğe bağlı)'), { target: { value: '2026-12-31' } });
  fireEvent.click(screen.getByRole('button', { name: "Showcase'e ana teklif yaz" }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_ana_teklif', tutar: 8_000_000, faturali: false, baslik: 'Kurumsal site', gecerlilik: '2026-12-31' });
});

it('müşterisiz kartta müşteri seçilince düğme ana teklife döner ve musteriId gider', async () => {
  const gonder = vi.fn();
  ofisIle(createElement(FiyatKartFormu, { veri: site, mesgul: false, gonder }), { kopru: sahteKopru({ 'musteri.liste': listeYaniti }) });
  const secim = await screen.findByLabelText(/^Müşteri/) as HTMLSelectElement;
  await waitFor(() => expect(secim.options).toHaveLength(2));
  fireEvent.change(secim, { target: { value: A } });
  fireEvent.click(screen.getByRole('button', { name: 'Öneriyi kullan' }));
  fireEvent.click(screen.getByRole('button', { name: "Showcase'e ana teklif yaz" }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_ana_teklif', tutar: 8_000_000, faturali: false, baslik: 'Kurumsal site', gecerlilik: null, musteriId: A });
});

it('müşterili site kartında yerel onay ikinci düğmedir (Showcase v5 ya da bayat yansımada kart kilitlenmez)', () => {
  const gonder = vi.fn();
  ofisIle(createElement(FiyatKartFormu, { veri: site, mesgul: false, gonder, musteriId: A, musteriAdi: 'Alfa · Kurumsal site' }), { kopru: sahteKopru({}) });
  fireEvent.click(screen.getByRole('button', { name: 'Öneriyi kullan' }));
  fireEvent.click(screen.getByRole('button', { name: YEREL }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'site_fiyat_onayi', tutar: 8_000_000, faturali: false });
});

it('müşteri seçiminde şirket görünür (aynı adlı müşteriler ayrılır)', async () => {
  const B = '22222222-2222-4222-8222-222222222222';
  const iki = () => ({ ...listeYaniti(), musteriler: [{ ...musteri, sirket: 'Alfa AŞ' }, { ...musteri, id: B, sirket: 'Beta Ltd' }] });
  ofisIle(createElement(FiyatKartFormu, { veri: site, mesgul: false, gonder: vi.fn() }), { kopru: sahteKopru({ 'musteri.liste': iki }) });
  const secim = await screen.findByLabelText(/^Müşteri/) as HTMLSelectElement;
  await waitFor(() => expect(secim.options).toHaveLength(3));
  expect([...secim.options].map((o) => o.text)).toEqual(['Müşteri seçme (yalnız yerel)', 'Alfa · Alfa AŞ', 'Alfa · Beta Ltd']);
});

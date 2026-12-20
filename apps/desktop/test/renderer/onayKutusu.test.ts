// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { OnayKutusu } from '../../src/renderer/sekmeler/OnayKutusu.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
const SIFIR_BAKIM = { yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0 };
it('açık kartları sayar ve reddedilen kartı listeden çıkarır', async () => {
  let acik = true;
  const kart = { id: 1, tur: 'bag_onerisi', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Örnek', veri: { tur: 'bag_onerisi', sinyal: 'alt_ad', eylem: 'yerel_bag', bagTuru: 'repo', deger: 'a/b', fqdn: null }, kanitOzeti: 'Kanıt', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };
  const kopru = sahteKopru({ 'oneri.liste': () => ({ gizli: false, kartlar: acik ? [kart] : [], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: acik ? 1 : 0, ...SIFIR_BAKIM } }), 'oneri.reddet': () => { acik = false; return { kart: { ...kart, durum: 'reddedildi' } }; } });
  const sayi = vi.fn(); ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: sayi }), { kopru });
  await screen.findByText('Kanıt'); await waitFor(() => expect(sayi).toHaveBeenCalledWith(1));
  expect(kopru.cagrilar.some((c) => c.method === 'oneri.uygula')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Reddet' }));
  await waitFor(() => expect(screen.queryByText('Kanıt')).toBeNull()); await waitFor(() => expect(sayi).toHaveBeenLastCalledWith(0));
});
it('kayıt modunda önerileri istemez', () => {
  const kopru = sahteKopru({}); ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru, kayitModu: true });
  expect(screen.getByText('Kayıt modunda gizli')).toBeTruthy(); expect(kopru.cagrilar).toHaveLength(0);
});
it('önizleme onaylanmadan uygulama çağrısı yapmaz', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  const kart = { id: 2, tur: 'kesif_farki', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Örnek', veri: { tur: 'kesif_farki', altTur: 'bitis_ileri', eylem: 'showcase_bitis', alan: 'ornek.test', fqdn: null, oncekiGun: null, yeniGun: null, kayitGun: null, kaynak: null, dogrulamaAt: null, oncekiDeger: null, yeniDeger: null }, kanitOzeti: 'Kanıt', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };
  const onayId = '11111111-1111-4111-8111-111111111111'; const hash = 'abcdefghijklmnop';
  const kopru = sahteKopru({ 'oneri.liste': () => ({ gizli: false, kartlar: [kart], acikSayilari: { kesif_farki: 1, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR_BAKIM } }), 'oneri.onizle': () => ({ onayId, hash, beklenenRevizyon: 1, degisiklik: { eylem: 'showcase_bitis', hizmetId: null, alanlar: [] } }), 'oneri.uygula': () => ({ kart: { ...kart, durum: 'uygulandi' } }) });
  ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Önizle' }));
  expect(await screen.findByRole('button', { name: 'Onayla ve uygula' })).toBeTruthy();
  expect(kopru.cagrilar.some((c) => c.method === 'oneri.uygula')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Onayla ve uygula' }));
  await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'oneri.uygula', params: { oneriId: 2, onayId, hash } }));
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});
it('sekme kapalıyken yalnız sayıları ister; kartlar DOM\'a yazılmaz', async () => {
  const kart = { id: 3, tur: 'bag_onerisi', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Gizli Müşteri', veri: { tur: 'bag_onerisi', sinyal: 'alt_ad', eylem: 'yerel_bag', bagTuru: 'repo', deger: 'a/b', fqdn: null }, kanitOzeti: 'Gizli kanıt', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };
  const kopru = sahteKopru({ 'oneri.liste': (p) => ({ gizli: false, kartlar: (p as { yalnizSayilar?: boolean }).yalnizSayilar ? [] : [kart], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 1, ...SIFIR_BAKIM } }) });
  const sayi = vi.fn(); ofisIle(createElement(OnayKutusu, { aktif: false, onSayi: sayi }), { kopru });
  await waitFor(() => expect(sayi).toHaveBeenCalledWith(1));
  expect(kopru.cagrilar.every((c) => (c.params as { yalnizSayilar?: boolean }).yalnizSayilar === true)).toBe(true);
  expect(screen.queryByText('Gizli kanıt')).toBeNull();
});
it('bakım kartı: taslak → önizle (girdiyle) → onayla; ihlal ve taslakta Reddet yok', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  const taslak = { id: 4, tur: 'yenileme_taslagi', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Örnek', veri: { tur: 'yenileme_taslagi', eylem: 'showcase_bakim_alacagi', eylemler: ['showcase_bakim_alacagi'], donemBaslangic: '2026-01-05', donemBitis: '2027-01-05', tutarKurus: 150050, paraBirimi: 'TRY', fiyatKaynagi: 'onceki_yil', gecikmis: false, adim: 'taslak' }, kanitOzeti: 'Taslak kanıtı', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };
  const onayId = '11111111-1111-4111-8111-111111111111'; const hash = 'abcdefghijklmnop';
  const kopru = sahteKopru({
    'oneri.liste': () => ({ gizli: false, kartlar: [taslak], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR_BAKIM, yenileme_taslagi: 1 } }),
    'bakim.durum': () => ({ gizli: false, sonTaramaGunu: '2026-11-25', kacanGun: 20, enAcilOneriId: null, musteriler: [], hizmetler: [] }),
    'oneri.onizle': () => ({ onayId, hash, beklenenRevizyon: 2, degisiklik: { eylem: 'showcase_bakim_alacagi', hizmetId: null, alanlar: [] } }),
    'oneri.uygula': () => ({ kart: { ...taslak, durum: 'uygulandi' } }),
  });
  const sayi = vi.fn(); ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: sayi }), { kopru });
  expect(await screen.findByText(/20 gün kapalıydı/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reddet' })).toBeNull();
  await waitFor(() => expect(sayi).toHaveBeenCalledWith(1));
  fireEvent.click(screen.getByRole('button', { name: 'Taslağı kaydet' }));
  expect(await screen.findByRole('button', { name: 'Onayla ve uygula' })).toBeTruthy();
  expect(kopru.cagrilar).toContainEqual({ method: 'oneri.onizle', params: { oneriId: 4, girdi: { eylem: 'showcase_bakim_alacagi', tutar: 150050 } } });
  expect(kopru.cagrilar.some((c) => c.method === 'oneri.uygula')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Onayla ve uygula' }));
  await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'oneri.uygula', params: { oneriId: 4, onayId, hash } }));
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});
it('tahsilat kartı: ödeme tarihi girilmeden önizleme çağrısı yapılmaz', async () => {
  const kart = { id: 9, tur: 'tahsilat', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Örnek', veri: { tur: 'tahsilat', eylem: 'showcase_odendi', eylemler: ['showcase_odendi', 'showcase_bol'], odemeId: '55555555-5555-4555-8555-555555555555', donemBaslangic: '2026-01-05', donemBitis: '2027-01-05', tutarKurus: 100001, paraBirimi: 'TRY', vade: '2027-01-05' }, kanitOzeti: 'Tahsilat kanıtı', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };
  const kopru = sahteKopru({ 'oneri.liste': () => ({ gizli: false, kartlar: [kart], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR_BAKIM, tahsilat: 1 } }) });
  ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Ödendi' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Ödeme tarihi gerekli');
  expect(kopru.cagrilar.some((c) => c.method === 'oneri.onizle')).toBe(false);
  expect(screen.getByRole('radio', { name: /Kısmi tahsilat/ })).toBeTruthy();
});
it('fatura kesimi yalnız önizleme ve açık onayla uygulanır', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  const kart = { id: 21, tur: 'fatura_kesim', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Müşteri', veri: { tur: 'fatura_kesim', eylem: 'showcase_fatura_kesildi', eylemler: ['showcase_fatura_kesildi', 'showcase_fatura_iptal'], faturaId: '11111111-1111-4111-8111-111111111111', belgeTuru: 'e_arsiv', tutarKurus: 1000, paraBirimi: 'TRY', odemeIdleri: [], not: null }, kanitOzeti: 'Fatura', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };
  const onayId = '11111111-1111-4111-8111-111111111111'; const hash = 'abcdefghijklmnop';
  const kopru = sahteKopru({ 'oneri.liste': () => ({ gizli: false, kartlar: [kart], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR_BAKIM, fatura_kesim: 1 } }), 'oneri.onizle': () => ({ onayId, hash, beklenenRevizyon: 1, degisiklik: { eylem: 'showcase_fatura_kesildi', hizmetId: null, alanlar: [] } }), 'oneri.uygula': () => ({ kart: { ...kart, durum: 'uygulandi' } }) });
  ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru });
  fireEvent.change(await screen.findByLabelText('Belge numarası'), { target: { value: ' abc-1 ' } });
  fireEvent.change(screen.getByLabelText('Belge tarihi'), { target: { value: '2026-11-25' } });
  expect(screen.queryByRole('button', { name: 'Reddet' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Fatura kesildi' }));
  await screen.findByRole('button', { name: 'Onayla ve uygula' });
  expect(kopru.cagrilar.some((c) => c.method === 'oneri.uygula')).toBe(false);
  expect(kopru.cagrilar).toContainEqual({ method: 'oneri.onizle', params: { oneriId: 21, girdi: { eylem: 'showcase_fatura_kesildi', belgeTuru: 'e_arsiv', belgeNo: 'ABC-1', tarih: '2026-11-25', ettn: null, kdvOraniBp: null, kdvKurus: null } } });
  fireEvent.click(screen.getByRole('button', { name: 'Onayla ve uygula' }));
  await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'oneri.uygula', params: { oneriId: 21, onayId, hash } }));
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});

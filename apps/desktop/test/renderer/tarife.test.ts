// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { Tarife } from '../../src/renderer/sekmeler/finans/Tarife.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
/** Host ön doldurması (ofis.yaml `fiyat.kalibrasyonOnDolgu`); örnek rakamlar yalnız test içindir. */
const ON_DOLGU = {
  paraBirimi: 'TRY' as const, bazYil: 2026, saatlikKurus: 70_000, yuvarlamaKurus: 50_000, yuvarlamaYonu: 'yukari' as const,
  siteBantlari: { backendsiz: { altKurus: 1_000_000, ustKurus: 4_000_000 }, backendli: { altKurus: 3_000_000, ustKurus: 8_000_000 } },
  bakimTarifesi: { paraBirimi: 'TRY' as const, backendsizKurus: 250_000, backendliKurus: 500_000 },
};
it('katalog yoksa kalibrasyon host ön doldurmasıyla dolar; ön doldurma kaydetmez ve onaylamaz', async () => {
  const kopru = sahteKopru({ 'fiyat.durum': () => ({ gizli: false, kalibrasyon: 'yok', etkinSurum: null, katalog: null }), 'fiyat.kararlar': () => ({ gizli: false, kararlar: [] }), 'fiyat.kalibrasyonAl': () => ({ girdi: null, onDolgu: ON_DOLGU }) });
  ofisIle(createElement(Tarife, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Kalibrasyonu başlat' }));
  const saat = await screen.findByLabelText('Saatlik ücret') as HTMLInputElement;
  expect(saat.value).toBe('700,00');
  expect(screen.getByLabelText('Asgari ek iş bedeli (isteğe bağlı)')).toHaveProperty('value', '');
  expect(screen.getByLabelText('Backend yok: en az')).toHaveProperty('value', '10000,00');
  expect(screen.getByLabelText('Backend var: en çok')).toHaveProperty('value', '80000,00');
  expect(screen.getByLabelText('Bakım: backend var')).toHaveProperty('value', '5000,00');
  expect(screen.getByRole('note').textContent).toContain('onaylamadan katalog oluşmaz');
  expect(kopru.cagrilar.some((c) => c.method === 'fiyat.kalibrasyonKaydet' || c.method === 'fiyat.katalogOnayla')).toBe(false);
});
it('"Öneriyi göster" bantları, tarifeyi, boş KDV ve asgariyi null olarak kaydeder; senaryo istemez', async () => {
  const kopru = sahteKopru({ 'fiyat.durum': () => ({ gizli: false, kalibrasyon: 'yok', etkinSurum: null, katalog: null }), 'fiyat.kararlar': () => ({ gizli: false, kararlar: [] }), 'fiyat.kalibrasyonAl': () => ({ girdi: null, onDolgu: ON_DOLGU }), 'fiyat.kalibrasyonKaydet': () => ({ eksikler: ['saatlikKurus'] }) });
  ofisIle(createElement(Tarife, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Kalibrasyonu başlat' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Öneriyi göster' }));
  await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'fiyat.kalibrasyonKaydet')).toBe(true));
  const { girdi } = kopru.cagrilar.find((c) => c.method === 'fiyat.kalibrasyonKaydet')?.params as { girdi: Record<string, unknown> };
  expect(girdi).toMatchObject({
    saatlikKurus: 70_000, asgariEkIsKurus: null, kdvOraniBp: null, cevaplar: {}, yuvarlamaKurus: 50_000, yuvarlamaYonu: 'yukari',
    siteBantlari: { backendsiz: { altKurus: 1_000_000, ustKurus: 4_000_000 }, backendli: { altKurus: 3_000_000, ustKurus: 8_000_000 } },
    bakimTarifesi: { paraBirimi: 'TRY', backendsizKurus: 250_000, backendliKurus: 500_000 },
  });
  expect(kopru.cagrilar.some((c) => c.method === 'fiyat.katalogOnayla')).toBe(false);
});
it('kayıt modunda fiyat verisini istemez', async () => {
  const kopru = sahteKopru({}); ofisIle(createElement(Tarife, { aktif: true }), { kopru, kayitModu: true });
  await waitFor(() => expect(screen.getByText('Kayıt modunda gizli')).toBeTruthy());
  expect(kopru.cagrilar).toHaveLength(0);
});
it('öneriden sonra alan değişirse eski öneri ve Onayla düğmesi düşer (bayat hash onaylanmaz)', async () => {
  // Yalnız test kalibrasyonu; kodda karşılığı yok.
  const girdi = {
    paraBirimi: 'TRY' as const, bazYil: 2026, saatlikKurus: 100_000, asgariEkIsKurus: 300_000, yuvarlamaKurus: 10_000,
    yuvarlamaYonu: 'en_yakin' as const, aciliyetBp: null, yilCarpanlari: {}, bakimKapsami: [], cevaplar: { R01: 400_000 },
    siteBantlari: { backendsiz: { altKurus: 100_000, ustKurus: 200_000 }, backendli: { altKurus: 300_000, ustKurus: 400_000 } },
    bakimTarifesi: null, kdvOraniBp: null,
  };
  const kopru = sahteKopru({
    'fiyat.durum': () => ({ gizli: false, kalibrasyon: 'taslak', etkinSurum: null, katalog: null }),
    'fiyat.kararlar': () => ({ gizli: false, kararlar: [] }),
    'fiyat.kalibrasyonAl': () => ({ girdi }),
    'fiyat.kalibrasyonKaydet': () => ({ eksikler: [] }),
    'fiyat.katalogOner': () => ({
      surum: 1, hash: 'a'.repeat(32), onayId: '11111111-1111-4111-8111-111111111111', katalog: { surum: 1, ...girdi, hucreler: [] },
      senaryoKontrol: [{ kod: 'R01', cevapKurus: 400_000, hesapKurus: 400_000 }],
    }),
  });
  ofisIle(createElement(Tarife, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Kalibrasyonu başlat' }));
  await waitFor(() => expect((screen.getByLabelText('Saatlik ücret') as HTMLInputElement).value).toBe('1000,00'));
  fireEvent.click(screen.getByRole('button', { name: 'Öneriyi göster' }));
  await screen.findByRole('button', { name: 'Onayla' });
  fireEvent.change(screen.getByLabelText('Saatlik ücret'), { target: { value: '1200' } });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Onayla' })).toBeNull());
  expect(kopru.cagrilar.some((c) => c.method === 'fiyat.katalogOnayla')).toBe(false);
});

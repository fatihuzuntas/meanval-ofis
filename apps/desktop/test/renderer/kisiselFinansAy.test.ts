// @vitest-environment jsdom
// Kişisel finans: önceki/sonraki ay düğmeleri ve ortak dönem sıfırlaması.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ayKaydir, KisiselFinans } from '../../src/renderer/sekmeler/Kisisel/KisiselFinans.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ID = '11111111-1111-4111-8111-111111111111';
const satir = (tarih: string) => ({ id: ID, tarih, yon: 'gider', tutarKurus: 1000, paraBirimi: 'TRY', odeyenKurum: null, kategori: 'Market', karsiTaraf: 'Bim', not: null, billId: null });
const zarf = (deger: unknown) => ({ sinif: 'finans', deger });

function kur(silYaniti?: () => Promise<unknown>) {
  const kopru = sahteKopru({
    'kfinans.liste': (p) => zarf([satir((p as { baslangic: string }).baslangic)]),
    'kfinans.toplam': () => zarf([]),
    'kfinans.rapor': (p) => zarf({ ay: (p as { ay: string }).ay, oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] }),
    'kfinans.sil': silYaniti ?? (() => zarf(true)),
  });
  ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
  return kopru;
}
const donem = () => screen.getByLabelText(/^Dönem:/) as HTMLInputElement;
const params = (k: ReturnType<typeof sahteKopru>, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params as Record<string, string>);

describe('ayKaydir', () => {
  it('yıl geçişi ve sınırlar', () => {
    expect(ayKaydir('2026-01', -1)).toBe('2025-12');
    expect(ayKaydir('2026-12', 1)).toBe('2027-01');
    expect(ayKaydir('2026-05', 1)).toBe('2026-06');
    expect(ayKaydir('0001-01', -1)).toBeNull();
    expect(ayKaydir('9999-12', 1)).toBeNull();
    expect(ayKaydir('', 1)).toBeNull();
    expect(ayKaydir('2026-13', 1)).toBeNull();
  });
});

describe('Kişisel Finans ay gezintisi', () => {
  it('düğmeler dönemi değiştirir; liste/toplam/rapor yeni dönemle çağrılır', async () => {
    const kopru = kur();
    fireEvent.change(donem(), { target: { value: '2026-01' } });
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.click(screen.getByRole('button', { name: 'Önceki ay' }));
    await waitFor(() => expect(donem().value).toBe('2025-12'));
    await waitFor(() => {
      expect(params(kopru, 'kfinans.liste').some((p) => p.baslangic === '2025-12-01' && p.bitis === '2025-12-31')).toBe(true);
      expect(params(kopru, 'kfinans.toplam').some((p) => p.baslangic === '2025-12-01')).toBe(true);
      expect(params(kopru, 'kfinans.rapor').some((p) => p.ay === '2025-12')).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki ay' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki ay' }));
    await waitFor(() => expect(donem().value).toBe('2026-02'));
  });

  it('geçişte süzgeç, düzenleme ve silme onayı sıfırlanır', async () => {
    kur();
    fireEvent.change(donem(), { target: { value: '2026-03' } });
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.change(screen.getByRole('combobox', { name: /Kategoriye göre/ }), { target: { value: 'Market' } });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini düzenle' }));
    await screen.findByRole('region', { name: 'Hareketi düzenle' });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    expect(screen.getByRole('button', { name: 'Silmeyi onayla' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki ay' }));
    await waitFor(() => expect(donem().value).toBe('2026-04'));
    expect(screen.queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Hareketi düzenle' })).toBeNull();
    expect((screen.getByRole('combobox', { name: /Kategoriye göre/ }) as HTMLSelectElement).value).toBe('');
  });

  it('geciken silme hatası yeni dönemde görünmez', async () => {
    let birak: () => void = () => undefined;
    const bekle = new Promise<void>((r) => { birak = r; });
    kur(async () => { await bekle; return { sinif: 'finans', hata: { kod: 'ic_hata', mesaj: 'silinemedi' } }; });
    fireEvent.change(donem(), { target: { value: '2026-03' } });
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki ay' }));
    await waitFor(() => expect(donem().value).toBe('2026-04'));
    birak();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/silinemedi/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull();
  });

  it('boş dönemde düğmeler disabled', async () => {
    kur();
    fireEvent.change(donem(), { target: { value: '' } });
    await waitFor(() => {
      expect((screen.getByRole('button', { name: 'Önceki ay' }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Sonraki ay' }) as HTMLButtonElement).disabled).toBe(true);
    });
  });
});

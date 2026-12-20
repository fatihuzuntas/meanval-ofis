// @vitest-environment jsdom
// Sahne arayüzü — M12 kabul 1-2: Esc turu keser / sinemadan çıkar; sinemada chrome (üst bar, sekmeler, panel) tamamen
// gizlenir. jsdom'da WebGL yok: sahne çizilmez ama araç çubuğu, Esc dinleyicisi ve kök sınıfları çalışır.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { SahneAnahtari, SahneAraclari, SahneKatmani, sinemaSinifiUygula } from '../../src/renderer/sahne/SahneKatmani.js';

beforeEach(() => {
  useSahneDeposu.setState({ tur: null, sinema: false, acik: true, kisaEtiket: false });
});
afterEach(() => {
  cleanup();
  document.documentElement.className = '';
});

describe('M12 · Esc ve sinema', () => {
  it('Esc önce turu keser, sonra sinemadan çıkar', () => {
    render(createElement(SahneKatmani, { kayitModu: true, odakKurum: null }));
    act(() => {
      useSahneDeposu.setState({ tur: { indeks: 1, toplam: 8, baslik: 'Oda', cumle: '…', kayitModu: true }, sinema: true });
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useSahneDeposu.getState().tur).toBeNull();
    expect(useSahneDeposu.getState().sinema).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useSahneDeposu.getState().sinema).toBe(false);
  });

  it('araç çubuğu: durum özeti, ön ayarlar, Gündüz/Akşam, Sinema; seyrekler "Diğer"de, kalkanlar yok', () => {
    render(createElement(SahneKatmani, { kayitModu: true, odakKurum: null }));
    render(createElement(SahneAraclari, { olaylar: undefined }));
    expect(screen.getByText('Herkes oturuyor')).toBeTruthy();
    act(() => useSahneDeposu.getState().ozetAyarla(3, 2));
    expect(screen.getByText('3 kişi çalışıyor')).toBeTruthy();
    expect(screen.getByText(/2 uygulama/)).toBeTruthy();
    fireEvent.click(screen.getByText('Gündüz'));
    expect(useSahneDeposu.getState().aksam).toBe(true);
    expect(document.documentElement.classList.contains('sahne-aksam')).toBe(true);
    expect(screen.getByRole('button', { name: 'Ana ofis' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ortak alanlar' })).toBeTruthy();
    for (const yok of ['Demo görev', 'x8', 'Tanıtım turu', 'Ölçüm', 'Sahne']) expect(screen.queryByRole('button', { name: yok })).toBeNull();
    // "Diğer" açılırı: Son koşu x8 ve Kısa etiket (popover içeriği DOM'da).
    const diger = screen.getByRole('button', { name: 'Diğer' });
    const acilir = document.getElementById(diger.getAttribute('popovertarget') ?? '');
    expect(acilir?.getAttribute('popover')).toBe('auto');
    // Olay tamponu yokken yeniden oynatım düğmesi pasif.
    expect((screen.getByText('Son koşu x8') as HTMLButtonElement).disabled).toBe(true);
    expect(acilir?.contains(screen.getByText('Son koşu x8'))).toBe(true);
    fireEvent.click(screen.getByText('Kısa etiket'));
    expect(useSahneDeposu.getState().kisaEtiket).toBe(true);
    fireEvent.click(screen.getByText('Sinema'));
    expect(useSahneDeposu.getState().sinema).toBe(true);
    // Sinemada araç çubuğunda yalnız çıkış kalır.
    expect(screen.queryByText('Diğer')).toBeNull();
    fireEvent.click(screen.getByText('Sinemadan çık (Esc)'));
    expect(useSahneDeposu.getState().sinema).toBe(false);
  });

  it('sahne kapalıyken araç çubuğu çizilmez; üst bardaki Sahne anahtarı yerinde kalır ve açar', () => {
    Object.defineProperty(window, 'WebGL2RenderingContext', { value: function WebGL2() { /* sahte */ }, configurable: true });
    try {
      act(() => useSahneDeposu.setState({ acik: false }));
      render(createElement(SahneAraclari, { olaylar: undefined }));
      render(createElement(SahneAnahtari));
      expect(screen.queryByRole('toolbar')).toBeNull();
      const anahtar = screen.getByRole('button', { name: 'Sahne' });
      expect(anahtar.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(anahtar);
      expect(useSahneDeposu.getState().acik).toBe(true);
      expect(screen.getByRole('button', { name: 'Sahne' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('toolbar', { name: 'Ofis sahnesi' })).toBeTruthy();
    } finally {
      Reflect.deleteProperty(window, 'WebGL2RenderingContext');
    }
  });

  it('sinemada kök sınıf açılır/kapanır (CSS kuralı test/sahne/m12.test.ts\'te)', () => {
    sinemaSinifiUygula(document.documentElement, true);
    expect(document.documentElement.classList.contains('sahne-sinema')).toBe(true);
    sinemaSinifiUygula(document.documentElement, false);
    expect(document.documentElement.classList.contains('sahne-sinema')).toBe(false);
  });
});

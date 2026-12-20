// @vitest-environment jsdom
// Eşleme QR kodu: SVG + tek path, erişilebilir ad, belirlenimci çizim, pano düğmesi yalnız pano varken.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QR_BOYUTU, QrKod, qrYolu } from '../../src/renderer/sekmeler/baglantilar/QrKod.js';

const METIN = 'https://cep.ornek.test/#e=eyJ2IjoxLCJyIjoiaHR0cHM6Ly9jZXAub3JuZWsudGVzdCJ9';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('QrKod', () => {
  it('svg role=img, aria-label, beyaz zemin ve tek path çizer; canvas/img yok', () => {
    const { container } = render(createElement(QrKod, { metin: METIN }));
    const svg = screen.getByRole('img', { name: 'Telefon eşleme QR kodu' });
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg.getAttribute('width')).toBe(String(QR_BOYUTU));
    const { boyut, yol } = qrYolu(METIN);
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${boyut} ${boyut}`);
    expect(svg.querySelector('rect')?.getAttribute('fill')).toBe('#ffffff');
    const yollar = svg.querySelectorAll('path');
    expect(yollar).toHaveLength(1);
    expect(yollar[0]?.getAttribute('d')).toBe(yol);
    expect(yol).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(container.querySelector('canvas, img')).toBeNull();
    expect(container.textContent).toContain('Yalnız kendi telefonunda aç');
  });

  it('aynı metin aynı path, farklı metin farklı path üretir', () => {
    expect(qrYolu(METIN)).toEqual(qrYolu(METIN));
    expect(qrYolu(METIN).yol).not.toBe(qrYolu(`${METIN}x`).yol);
    const ilk = render(createElement(QrKod, { metin: METIN })).container.querySelector('path')?.getAttribute('d');
    cleanup();
    const ikinci = render(createElement(QrKod, { metin: METIN })).container.querySelector('path')?.getAttribute('d');
    expect(ilk).toBe(ikinci);
  });

  it('kenar boşluğu (border 2) koyu modül içermez', () => {
    const { boyut, yol } = qrYolu(METIN);
    const kareler = [...yol.matchAll(/M(\d+) (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    for (const [x, y] of kareler) {
      expect(x).toBeGreaterThanOrEqual(2);
      expect(y).toBeGreaterThanOrEqual(2);
      expect(x).toBeLessThan(boyut - 2);
      expect(y).toBeLessThan(boyut - 2);
    }
  });

  it('pano yoksa kopyala düğmesi yok; varsa bağlantıyı kopyalar ve bildirir', async () => {
    render(createElement(QrKod, { metin: METIN }));
    expect(screen.queryByRole('button', { name: 'Bağlantıyı kopyala' })).toBeNull();
    cleanup();
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(createElement(QrKod, { metin: METIN }));
    fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı kopyala' }));
    await act(async () => { await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(METIN);
    expect(screen.getByText('Bağlantı kopyalandı.')).toBeTruthy();
  });
});

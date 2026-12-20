// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { HesapGorunumu } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { KotaPaneli } from '../../src/renderer/sekmeler/hesaplar/KotaPaneli.js';

afterEach(cleanup);

const SIMDI = 1_800_000_000_000;
function gorunum(pencereler: HesapGorunumu['pencereler'], ek: Partial<HesapGorunumu> = {}): HesapGorunumu {
  return {
    hesapId: 'a', saglayici: 'claude', saglik: 'hazir', pencereler, haftalik: null, limitBitis: null, gozlemTs: SIMDI - 5 * 60_000,
    kaynak: 'yokla', ofisDurUstunde: false, tasarrufUstunde: false, not: null, ...ek,
  };
}
const oku = (g: HesapGorunumu) => render(createElement(KotaPaneli, { gorunum: g, simdi: SIMDI }));
const CLAUDE = gorunum([
  { ad: 'five_hour', kullanim: 0.42, sifirlanma: SIMDI + (2 * 60 + 14) * 60_000, durum: 'allowed' },
  { ad: 'seven_day', kullanim: 0.7, sifirlanma: SIMDI + 3 * 86_400_000, durum: 'allowed_warning' },
  { ad: 'seven_day_model:Fable', kullanim: 0.95, sifirlanma: null, durum: 'allowed', grup: 'Fable' },
]);

describe('KotaPaneli', () => {
  it('kompakt: 5 saat ve haftalık satırı, yüzde, göreli sıfırlanma, ton; grup gizli', () => {
    const { container } = oku(CLAUDE);
    expect(screen.getByRole('button', { name: '5 saat: %42, 2 sa 14 dk sonra sıfırlanır' })).toBeTruthy();
    expect(screen.getByText('2 sa 14 dk sonra sıfırlanır')).toBeTruthy();
    const tonlar = [...container.querySelectorAll('.kota-satir')].map((e) => e.getAttribute('data-ton'));
    expect(tonlar).toEqual(['iyi', 'uyari']);
    expect(container.querySelector('[data-ikon="ucgen"]')).not.toBeNull();
    expect(screen.queryByText('Haftalık · Fable')).toBeNull();
    expect(container.querySelector('.kota-son')?.textContent).toBe('Son yoklama: 5 dk önce');
  });

  it('Tümü: grup başlığı ve model penceresi kırmızı (>%85)', () => {
    const { container } = oku(CLAUDE);
    const dugme = screen.getByRole('button', { name: 'Tümü (3)' });
    fireEvent.click(dugme);
    expect(dugme.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('heading', { level: 5, name: 'Fable' })).toBeTruthy();
    const fable = container.querySelector('.kota-grup .kota-satir');
    expect(fable?.getAttribute('data-ton')).toBe('hata');
    expect(container.querySelector('.kota-grup .kota-yuzde')?.textContent).toBe('%95');
  });

  it('rejected kırmızı; bilinmeyen kullanım "Bilinmiyor"', () => {
    const { container } = oku(gorunum([
      { ad: 'five_hour', kullanim: 0.1, sifirlanma: null, durum: 'rejected' },
      { ad: 'seven_day', kullanim: null, sifirlanma: null, durum: null },
    ]));
    expect([...container.querySelectorAll('.kota-satir')].map((e) => e.getAttribute('data-ton'))).toEqual(['hata', 'bilinmiyor']);
    expect(container.querySelectorAll('.kota-yuzde')[1]?.textContent).toBe('Bilinmiyor');
  });

  it('agy: ana pencere yoksa her grubun en dolusu; Tümü grupları açar', () => {
    oku(gorunum([
      { ad: 'k1', kullanim: 0.2, sifirlanma: null, durum: null, grup: 'Gemini Models' },
      { ad: 'k2', kullanim: 0.5, sifirlanma: null, durum: null, grup: 'Claude and GPT models' },
      { ad: 'k3', kullanim: 0.1, sifirlanma: null, durum: null, grup: 'Claude and GPT models' },
    ], { saglayici: 'agy' }));
    expect(screen.getByText('k1 · Gemini Models')).toBeTruthy();
    expect(screen.queryByText('k3 · Claude and GPT models')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tümü (3)' }));
    expect(screen.getByText('k3 · Claude and GPT models')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 5, name: 'Claude and GPT models' })).toBeTruthy();
  });

  it('ipucu: hover ve odakta açılır, Escape kapatır; kesin zaman, kimlik, grup, durum, son yoklama', () => {
    oku(CLAUDE);
    const dugme = screen.getByRole('button', { name: /^5 saat:/ });
    const ipucu = document.getElementById(dugme.getAttribute('aria-describedby') ?? '');
    expect(ipucu?.hasAttribute('hidden')).toBe(true);
    fireEvent.focus(dugme);
    expect(ipucu?.hasAttribute('hidden')).toBe(false);
    expect(ipucu?.getAttribute('role')).toBe('tooltip');
    const t = within(ipucu as HTMLElement);
    expect(t.getByText('five_hour')).toBeTruthy();
    expect(t.getByText('Serbest')).toBeTruthy();
    expect(t.getByText(/5 dk önce/)).toBeTruthy();
    expect(t.getByText('%42')).toBeTruthy();
    fireEvent.keyDown(dugme, { key: 'Escape' });
    expect(ipucu?.hasAttribute('hidden')).toBe(true);
    fireEvent.mouseEnter(dugme.parentElement as HTMLElement);
    expect(ipucu?.hasAttribute('hidden')).toBe(false);
    fireEvent.mouseLeave(dugme.parentElement as HTMLElement);
    expect(ipucu?.hasAttribute('hidden')).toBe(true);
  });

  it('kredi çipi: bakiye, kapalı nedeni, harcama sınırı, ücretsiz sıfırlama; ipucunda ayrıntı', () => {
    oku(gorunum([], {
      kredi: { etkin: false, bakiye: 12.5, kullanim: 0.5, sinirsiz: false, kapaliNedeni: 'out_of_credits', harcamaSiniriDolu: true, ucretsizSifirlama: 2 },
    }));
    expect(screen.getByText('Kota bilgisi yok — «Yokla» ile sorgula.')).toBeTruthy();
    const cip = screen.getByRole('button', { name: 'Kredi 12,5' });
    fireEvent.focus(cip);
    const ipucu = document.getElementById(cip.getAttribute('aria-describedby') ?? '') as HTMLElement;
    expect(within(ipucu).getByText('%50')).toBeTruthy();
    expect(within(ipucu).getByText('Kredi bitti')).toBeTruthy();
    expect(screen.getAllByText('Kredi bitti').length).toBe(2);
    expect(screen.getAllByText('Harcama sınırı doldu').length).toBe(1);
    expect(screen.getByText('2 ücretsiz sıfırlama hakkı')).toBeTruthy();
  });

  it('kredi yok ve gözlem yok: çip yok, "Son yoklama: hiç"', () => {
    oku(gorunum([], { gozlemTs: null }));
    expect(screen.queryByRole('button', { name: /Kredi/ })).toBeNull();
    expect(screen.getByText('Son yoklama: hiç')).toBeTruthy();
  });
});

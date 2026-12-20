// @vitest-environment jsdom
// Tasarım bileşenleri: rozet, sayaç, ikon, ton sırası, göreli zaman, vurgu.
import { cleanup, render, screen } from '@testing-library/react';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Ikon } from '../../src/renderer/tasarim/Ikon.js';
import { DurumRozeti, SayacSeridi } from '../../src/renderer/tasarim/Rozet.js';
import { enKotuTon, TON_ONCELIGI, TONLAR, type Ton } from '../../src/renderer/tasarim/ton.js';
import { vurguRef } from '../../src/renderer/tasarim/vurgu.js';
import { goreliZaman } from '../../src/renderer/tasarim/zaman.js';

afterEach(cleanup);

describe('DurumRozeti', () => {
  for (const ton of TONLAR) {
    it(`${ton}: ikon + tam metin`, () => {
      const { container } = render(h(DurumRozeti, { ton, etiket: 'Etiket X' }));
      const r = screen.getByText('Etiket X');
      expect(r.getAttribute('data-ton')).toBe(ton);
      expect(r.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(container.textContent).toBe('Etiket X');
    });
  }
});

describe('Ikon', () => {
  it('title ve style yok', () => {
    const { container } = render(h(Ikon, { ad: 'zincir' }));
    expect(container.querySelector('title')).toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
    expect(container.querySelector('svg')?.getAttribute('focusable')).toBe('false');
  });
});

describe('SayacSeridi', () => {
  it('liste adı ve sıfır işareti', () => {
    render(h(SayacSeridi, { etiket: 'Özet', kalemler: [{ ton: 'hata', sayi: 0, etiket: 'Hata' }, { ton: 'iyi', sayi: 3, etiket: 'İyi' }] }));
    const liste = screen.getByRole('list', { name: 'Özet' });
    const ogeler = liste.querySelectorAll('li');
    expect(ogeler[0]?.getAttribute('data-sifir')).toBe('true');
    expect(ogeler[1]?.getAttribute('data-sifir')).toBe('false');
  });
});

describe('ton', () => {
  it('öncelik sırası ve enKotuTon', () => {
    expect(TON_ONCELIGI.hata).toBe(0);
    expect(TON_ONCELIGI.iyi).toBe(5);
    expect(enKotuTon([])).toBe('bilinmiyor');
    const t: Ton[] = ['iyi', 'surec', 'uyari'];
    expect(enKotuTon(t)).toBe('uyari');
    expect(enKotuTon(['iyi', 'hata'])).toBe('hata');
  });
});

describe('goreliZaman', () => {
  const S = 1_000_000_000_000;
  const f = (fark: number) => goreliZaman(S - fark, S);
  it('sınırlar', () => {
    expect(f(59_000)).toBe('az önce');
    expect(f(60_000)).toBe('1 dk önce');
    expect(f(59 * 60_000)).toBe('59 dk önce');
    expect(f(23 * 3_600_000)).toBe('23 sa önce');
    expect(f(24 * 3_600_000)).toBe('dün');
    expect(f(47 * 3_600_000)).toBe('dün');
    expect(f(29 * 86_400_000)).toBe('29 gün önce');
    expect(f(31 * 86_400_000)).not.toMatch(/önce|dün/);
    expect(f(-5000)).not.toMatch(/önce|dün/);
  });
});

describe('vurguRef', () => {
  it('atar, null kaldırır, setAttribute kullanmaz', () => {
    const el = document.createElement('div');
    const spy = vi.spyOn(el, 'setAttribute');
    vurguRef('#2F80ED')(el);
    expect(el.style.getPropertyValue('--t-vurgu')).toBe('#2F80ED');
    vurguRef(null)(el);
    expect(el.style.getPropertyValue('--t-vurgu')).toBe('');
    expect(spy).not.toHaveBeenCalled();
  });
});

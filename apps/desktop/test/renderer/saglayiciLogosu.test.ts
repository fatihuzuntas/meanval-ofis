// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { SAGLAYICI_ADLARI, SaglayiciLogosu } from '../../src/renderer/ortak/SaglayiciLogosu.js';

afterEach(cleanup);

const DEGERLER = ['claude', 'codex', 'agy', 'tumu'] as const;

describe('SaglayiciLogosu', () => {
  it.each(DEGERLER)('%s için svg çıkar', (s) => {
    const { container } = render(createElement(SaglayiciLogosu, { saglayici: s }));
    const svg = container.querySelector(`svg[data-saglayici="${s}"]`);
    expect(svg).not.toBeNull();
  });

  it('etiket yokken süstür', () => {
    const { container } = render(createElement(SaglayiciLogosu, { saglayici: 'claude' }));
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.hasAttribute('role')).toBe(false);
  });

  it('etiket varken role=img ve aria-label', () => {
    const { container } = render(createElement(SaglayiciLogosu, { saglayici: 'codex', etiket: 'Codex' }));
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Codex');
    expect(svg?.hasAttribute('aria-hidden')).toBe(false);
  });

  it.each(DEGERLER)('%s CSP dostu: style, title, image, href, http yok', (s) => {
    const { container } = render(createElement(SaglayiciLogosu, { saglayici: s, etiket: 'x' }));
    expect(container.querySelector('title, image, style')).toBeNull();
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(el.hasAttribute('style')).toBe(false);
      expect(el.hasAttribute('href')).toBe(false);
      expect(el.hasAttribute('xlink:href')).toBe(false);
      for (const a of Array.from(el.attributes)) expect(a.value).not.toContain('http');
    }
    expect(container.textContent).toBe('');
  });

  it('boyut width/height değerine yansır', () => {
    const { container } = render(createElement(SaglayiciLogosu, { saglayici: 'agy', boyut: 32 }));
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('32');
    expect(svg?.getAttribute('height')).toBe('32');
  });

  it('varsayılan boyut 18', () => {
    const { container } = render(createElement(SaglayiciLogosu, { saglayici: 'agy' }));
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('18');
  });

  it('SAGLAYICI_ADLARI üç anahtar içerir', () => {
    expect(Object.keys(SAGLAYICI_ADLARI).sort()).toEqual(['agy', 'claude', 'codex']);
  });
});

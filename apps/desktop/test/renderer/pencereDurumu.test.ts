// @vitest-environment jsdom
// Renderer pencere durumu: platform ve tam ekran `<html>` özniteliğine yazılır.
import { describe, expect, it, vi } from 'vitest';
import type { OfisKoprusu, PencereDurumu } from '../../src/ortak/kopru.js';
import { pencereDurumuKur } from '../../src/renderer/kabuk/pencereDurumu.js';

describe('pencereDurumuKur', () => {
  it('data-platform ve data-tam-ekran kurar; bırakınca dinleyici kalkar', () => {
    const kok = document.createElement('html');
    let dinleyici: ((d: PencereDurumu) => void) | null = null;
    const birakici = vi.fn(() => { dinleyici = null; });
    const kopru = {
      platform: 'darwin',
      pencereDurumu: (cb: (d: PencereDurumu) => void) => {
        dinleyici = cb;
        return birakici;
      },
    } as unknown as OfisKoprusu;
    const birak = pencereDurumuKur(kopru, kok);
    expect(kok.getAttribute('data-platform')).toBe('darwin');
    expect(kok.hasAttribute('data-tam-ekran')).toBe(false);
    dinleyici!({ tamEkran: true });
    expect(kok.getAttribute('data-tam-ekran')).toBe('evet');
    dinleyici!({ tamEkran: false });
    expect(kok.getAttribute('data-tam-ekran')).toBe('hayir');
    birak();
    expect(birakici).toHaveBeenCalledOnce();
  });

  it('köprü ya da alanlar yoksa öznitelik yazmaz ve atmaz', () => {
    const kok = document.createElement('html');
    expect(() => pencereDurumuKur(undefined, kok)()).not.toThrow();
    pencereDurumuKur({ platform: '' } as unknown as OfisKoprusu, kok)();
    expect(kok.hasAttribute('data-platform')).toBe(false);
  });
});

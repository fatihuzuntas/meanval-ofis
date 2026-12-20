// @vitest-environment jsdom
// Görev akışı görünümü regresyonları: tekil anahtar, geçmiş düğmesi, donmuş pencere, "devamı" sonrası dip, canlı bölge.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AkisSatiri } from '../../src/renderer/sekmeler/gorev/akisTurleri.js';
import { GorevAkisi, type GorevAkisiOzellikleri } from '../../src/renderer/sekmeler/gorev/GorevAkisi.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));
const taban = (id: number) => ({ id, ts: id * 1000, runId: 'r1', derinlik: 0 });
const metin = (id: number, m: string): AkisSatiri => ({ ...taban(id), tur: 'metin', metin: m });
const metinler = (n: number, bas = 1): AkisSatiri[] => Array.from({ length: n }, (_, i) => metin(bas + i, `satır ${bas + i}`));
const el = (satirlar: readonly AkisSatiri[], ek: Partial<GorevAkisiOzellikleri> = {}) =>
  createElement(GorevAkisi, { satirlar, kayitModu: false, ...ek });
const satirlarDom = () => Array.from(document.querySelectorAll('.akis-liste > li'));

/** jsdom yerleşim yapmaz: kap ölçüleri elle verilir. */
function olcu(log: HTMLElement, yukseklik: () => number, gorunur = 200) {
  Object.defineProperty(log, 'scrollHeight', { configurable: true, get: yukseklik });
  Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => gorunur });
}

describe('GorevAkisi düzeltmeleri', () => {
  it('done.soru ile kosu/bitti aynı id: yinelenen anahtar yok, kaydırınca satır çoğalmaz', () => {
    const hata = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const soru: AkisSatiri = { ...taban(812), tur: 'soru', soru: { sorular: [{ soru: 'Hangisi?', coklu: false, secenekler: [{ etiket: 'A' }] }] } };
    const satirlar: AkisSatiri[] = [
      { ...taban(810), tur: 'kosu', olay: 'basladi', metin: '' }, { ...taban(812), tur: 'kosu', olay: 'bitti', metin: '' }, soru,
    ];
    const { rerender } = render(el(satirlar));
    rerender(el([metin(1, 'önce'), ...satirlar]));
    rerender(el(satirlar));
    expect(document.querySelectorAll('.akis-kosu-bitti')).toHaveLength(1);
    expect(document.querySelectorAll('.akis-soru')).toHaveLength(1);
    expect(hata.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
  });

  it('geçmiş istenebiliyorsa 0 ya da az satırda da düğme var; sayı bilinmiyorsa yazılmaz', () => {
    const iste = vi.fn();
    render(el([], { tumunuIste: iste }));
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(iste).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Kayıtlı akış yok')).toBeTruthy();
    cleanup();
    render(el(metinler(5), { tumunuIste: iste }));
    expect(screen.getByRole('button', { name: 'Tümünü göster' })).toBeTruthy();
    cleanup();
    expect(render(el([])).container.textContent).toBe('');
  });

  it('daraltılmışken yukarı kaydırılınca okunan satırlar yeni satırda DOM\'dan sökülmez', () => {
    const { rerender } = render(el(metinler(12)));
    const log = screen.getByRole('log');
    olcu(log, () => 1000);
    const ilk = screen.getByText('satır 1').closest('li');
    act(() => { log.scrollTop = 0; fireEvent.scroll(log); });
    rerender(el(metinler(15)));
    expect(ilk?.isConnected).toBe(true);
    expect(satirlarDom()).toHaveLength(15);
    fireEvent.click(screen.getByRole('button', { name: /En sona git/ }));
    expect(satirlarDom()).toHaveLength(12);
    expect(screen.queryByText('satır 1')).toBeNull();
  });

  it('dipteyken "devamı" içeriği büyütürse dip yeniden ölçülür; sonraki satır dibe sıçratmaz', () => {
    const uzun = Array.from({ length: 12 }, (_, i) => `L${i + 1}`).join('\n');
    const { rerender } = render(el([metin(1, uzun)]));
    const log = screen.getByRole('log');
    let yukseklik = 1000;
    olcu(log, () => yukseklik);
    act(() => { log.scrollTop = 800; fireEvent.scroll(log); });
    expect(screen.queryByRole('button', { name: /En sona git/ })).toBeNull();
    yukseklik = 1600;
    fireEvent.click(screen.getByRole('button', { name: 'devamı' }));
    expect(screen.getByRole('button', { name: /En sona git/ })).toBeTruthy();
    rerender(el([metin(1, uzun), metin(2, 'yeni')]));
    expect(log.scrollTop).toBe(800);
  });

  it('tümü açıkken canlı bölge susar; bayat geçmiş yeniden istenir', () => {
    const iste = vi.fn();
    const { rerender } = render(el(metinler(20), { tumunuIste: iste }));
    expect(screen.getByRole('log').getAttribute('aria-live')).toBe('polite');
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(screen.getByRole('log').getAttribute('aria-live')).toBe('off');
    expect(iste).toHaveBeenCalledTimes(1);
    rerender(el(metinler(20), { tumunuIste: iste, gecmisBayat: true }));
    expect(iste).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Daralt' }));
    expect(screen.getByRole('log').getAttribute('aria-live')).toBe('polite');
  });

  it('CSS: kayan kap konumlu, mutlak .akis-sr dış kaydırma alanını uzatmaz', () => {
    const css = readFileSync(`${KOK}src/renderer/sekmeler/gorev/gorevAkisi.css`, 'utf8');
    const blok = /\.akis-log \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(blok).toMatch(/position: relative/);
    expect(blok).toMatch(/overflow-y: auto/);
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { SekmeCubugu } from '../../src/renderer/kabuk/SekmeCubugu.js';
import { GRUPLAR, grupBul, grupSayisi, sonrakiIndeks, TUM_SEKMELER, type SekmeId } from '../../src/renderer/kabuk/sekmeler.js';

afterEach(cleanup);

const TUM_KIMLIKLER: readonly SekmeId[] = [
  'canli', 'gorevler', 'yetenek', 'is-kabul', 'finans', 'vadeler', 'musteriler', 'kisisel', 'esleme', 'teslim', 'projeler',
  'onay-kutusu', 'su-an', 'ortamlar', 'hesaplar', 'rutinler', 'baglantilar',
];

describe('sekme grupları', () => {
  it('17 sekmenin her biri tam bir gruba ait', () => {
    expect(TUM_SEKMELER.map((s) => s.id).sort()).toEqual([...TUM_KIMLIKLER].sort());
    expect(GRUPLAR.map((g) => g.id)).toEqual(['is', 'projeler', 'para', 'kisisel', 'sistem']);
    expect(grupBul('esleme').id).toBe('projeler');
    expect(grupBul('canli').id).toBe('is');
    expect(grupBul('musteriler').id).toBe('para');
    expect(grupBul('onay-kutusu').id).toBe('para');
    expect(grupSayisi(grupBul('onay-kutusu'), { 'onay-kutusu': 3 })).toBe(3);
  });

  it('grup rozeti sekme sayaçlarını toplar', () => {
    const is = GRUPLAR[0];
    if (is === undefined) throw new Error('grup yok');
    expect(grupSayisi(is, { canli: 2, esleme: 5 })).toBe(2);
    expect(grupSayisi(GRUPLAR[1] ?? is, { canli: 2, esleme: 5 })).toBe(5);
  });

  it('ok/Home/End indeksi baştan sona döner', () => {
    expect(sonrakiIndeks('ArrowRight', 3, 4)).toBe(0);
    expect(sonrakiIndeks('ArrowLeft', 0, 4)).toBe(3);
    expect(sonrakiIndeks('Home', 2, 4)).toBe(0);
    expect(sonrakiIndeks('End', 1, 4)).toBe(3);
    expect(sonrakiIndeks('a', 1, 4)).toBeNull();
  });
});

describe('SekmeCubugu', () => {
  function ac(sekme: SekmeId, sayaclar = {}) {
    const secilen: SekmeId[] = [];
    const r = render(createElement(SekmeCubugu, { sekme, sayaclar, sec: (id: SekmeId) => secilen.push(id) }));
    return { secilen, r };
  }

  it('roving tabindex: yalnız seçili grup ve sekme odak sırasında; id ve aria-controls korunur', () => {
    ac('finans');
    const sekme = screen.getByRole('tab', { name: 'Finans' });
    expect(sekme.id).toBe('sekme-finans');
    expect(sekme.getAttribute('aria-controls')).toBe('panel-finans');
    expect(sekme.tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: 'Vadeler' }).tabIndex).toBe(-1);
    expect(screen.getByRole('tab', { name: 'Müşteriler' }).tabIndex).toBe(-1);
    expect(document.getElementById('grup-para')?.tabIndex).toBe(0);
    expect(document.getElementById('grup-is')?.tabIndex).toBe(-1);
    expect(document.getElementById('grup-para')?.getAttribute('aria-current')).toBe('true');
  });

  it('sekme satırında oklar seçer ve odaklar; Home/End uçlara gider', () => {
    const { secilen } = ac('ortamlar');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Ortamlar' }), { key: 'ArrowLeft' });
    expect(secilen.at(-1)).toBe('yetenek');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Ortamlar' }), { key: 'End' });
    expect(secilen.at(-1)).toBe('yetenek');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Ortamlar' }), { key: 'Home' });
    expect(secilen.at(-1)).toBe('ortamlar');
  });

  it('grup şeridinde oklar yalnız odağı taşır; tıklama grubun ilk sekmesini seçer', () => {
    const { secilen } = ac('is-kabul');
    fireEvent.keyDown(document.getElementById('grup-is') as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement?.id).toBe('grup-projeler');
    expect(secilen).toEqual([]);
    fireEvent.click(document.getElementById('grup-sistem') as HTMLElement);
    expect(secilen).toEqual(['ortamlar']);
  });

  it('eşleme ve canlı rozetleri kendi grubunda ve sekmesinde görünür', () => {
    ac('is-kabul', { canli: 3, esleme: 2 });
    expect(document.getElementById('grup-is')?.textContent).toContain('3');
    expect(document.getElementById('grup-projeler')?.textContent).toContain('2');
    expect(document.getElementById('sekme-canli')?.textContent).toBe('Canlı akış3');
  });
});

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ekranOku, ekranSil, ekranYaz, KAYIT_OMRU_MS } from '../src/cekirdek/ekranKaydi.js';

const IZINLI = new Set(['bugun', 'gorevler']);

function depo(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

describe('ekranKaydi', () => {
  it('yazılan ekranı taze ve izinliyse okur', () => {
    const d = depo();
    ekranYaz('gorevler', 1000, d);
    expect(ekranOku(IZINLI, 2000, d)).toBe('gorevler');
  });
  it('eski, bilinmeyen ya da bozuk kaydı yok sayar', () => {
    const d = depo();
    ekranYaz('gorevler', 1000, d);
    expect(ekranOku(IZINLI, 1000 + KAYIT_OMRU_MS + 1, d)).toBeNull();
    ekranYaz('hack', 1000, d);
    expect(ekranOku(IZINLI, 1500, d)).toBeNull();
    d.m.set('cep.sonEkran', '{bozuk');
    expect(ekranOku(IZINLI, 1500, d)).toBeNull();
  });
  it('depo hata atarsa sessiz kalır; silme çalışır', () => {
    const kirik = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
    expect(ekranOku(IZINLI, 1, kirik)).toBeNull();
    expect(() => { ekranYaz('bugun', 1, kirik); ekranSil(kirik); }).not.toThrow();
    const d = depo();
    ekranYaz('bugun', 1, d);
    ekranSil(d);
    expect(ekranOku(IZINLI, 2, d)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { calisiyorMu, pariltiOrani } from '../../src/renderer/sahne/mantik/parilti.js';

describe('çalışan karakter parıltısı', () => {
  it('yalnız çalışma durumlarında parlar; boşta, bitti ve onay beklemede sıfır', () => {
    for (const d of ['yaziyor', 'dusunuyor', 'komut', 'salonda_calisiyor'] as const) expect(calisiyorMu(d)).toBe(true);
    for (const d of ['bosta', 'bitti', 'onay_bekliyor', 'hata', 'limit'] as const) {
      expect(calisiyorMu(d)).toBe(false);
      expect(pariltiOrani(d, 0.3, false)).toBe(0);
    }
  });

  it('nabız 0 ile 0.8 arasında gidip gelir; azaltılmış harekette sabit', () => {
    const degerler = Array.from({ length: 40 }, (_, i) => pariltiOrani('yaziyor', i * 0.05, false));
    expect(Math.min(...degerler)).toBeLessThan(0.05);
    expect(Math.max(...degerler)).toBeGreaterThan(0.75);
    expect(Math.max(...degerler)).toBeLessThanOrEqual(0.8);
    expect(pariltiOrani('yaziyor', 0.1, true)).toBe(pariltiOrani('yaziyor', 0.7, true));
  });
});

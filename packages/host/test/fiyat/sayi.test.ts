import { describe, expect, it } from 'vitest';
import { bolYuvarla, medyan, yuvarla } from '../../src/fiyat/sayi.js';

describe('fiyat tamsayı yardımcıları', () => {
  it('bolYuvarla yarım yukarı; geçersiz bölme fırlatır', () => {
    expect(bolYuvarla(5, 2)).toBe(3);
    expect(bolYuvarla(4, 3)).toBe(1);
    expect(bolYuvarla(-5, 2)).toBe(-3);
    expect(bolYuvarla(0, 7)).toBe(0);
    expect(() => bolYuvarla(1, 0)).toThrow(RangeError);
    expect(() => bolYuvarla(0.5, 1)).toThrow(RangeError);
  });

  it('yuvarla: yukarı tavan, en yakın yarım yukarı; basamağa tam değer değişmez', () => {
    expect(yuvarla(123_401, 10_000, 'yukari')).toBe(130_000);
    expect(yuvarla(120_000, 10_000, 'yukari')).toBe(120_000);
    expect(yuvarla(124_999, 10_000, 'en_yakin')).toBe(120_000);
    expect(yuvarla(125_000, 10_000, 'en_yakin')).toBe(130_000);
    expect(() => yuvarla(1, 0, 'yukari')).toThrow(RangeError);
  });

  it('medyan: tek sayıda orta, çiftte iki ortancanın yuvarlanmış ortalaması, boşta null', () => {
    expect(medyan([3, 1, 2])).toBe(2);
    expect(medyan([1, 2, 3, 4])).toBe(3);
    expect(medyan([10, 20])).toBe(15);
    expect(medyan([])).toBeNull();
  });
});

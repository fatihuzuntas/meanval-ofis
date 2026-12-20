// Tur 4 bulgu 3: metot başına zaman aşımı; `yetenek.yokla` 90 sn, diğerleri varsayılan 30 sn.
import { describe, expect, it } from 'vitest';
import {
  istekZamanAsimiMs, METOT_ZAMAN_ASIMLARI, VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS,
} from '../src/main/zamanAsimlari.js';

describe('istekZamanAsimiMs', () => {
  it('yetenek.yokla 90 sn, haritada olmayan metot varsayılan 30 sn', () => {
    expect(VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS).toBe(30_000);
    expect(METOT_ZAMAN_ASIMLARI['yetenek.yokla']).toBe(90_000);
    expect(istekZamanAsimiMs('yetenek.yokla', VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS)).toBe(90_000);
    expect(istekZamanAsimiMs('ofis.durum', VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS)).toBe(30_000);
  });

  it('çağrıdaki açık süre haritayı ezer; seçenekteki varsayılan haritada olmayana uygulanır', () => {
    expect(istekZamanAsimiMs('yetenek.yokla', 30_000, 100)).toBe(100);
    expect(istekZamanAsimiMs('gorev.liste', 5000)).toBe(5000);
  });
});

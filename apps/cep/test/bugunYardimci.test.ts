// Saf Bugün yardımcıları: geçersiz paket günü yanlış tarihe kaymaz.
import { describe, expect, it } from 'vitest';
import { gunMetni } from '../src/ekranlar/bugunYardimci.js';

describe('gunMetni', () => {
  it('taşan gün sonraki aya kaymaz, ham metin döner', () => {
    expect(gunMetni('2026-02-31')).toBe('2026-02-31');
    expect(gunMetni('bozuk')).toBe('bozuk');
  });

  it('geçerli gün İstanbul biçiminde yazılır', () => {
    expect(gunMetni('2026-01-15')).toMatch(/^15 Ocak/);
  });
});

// Finans "Son hatalar": çözülmüş hatalar listelenmez, aynı mesaj tek satırda sayılır.
import { describe, expect, it } from 'vitest';
import type { FinansHataKaydi } from '@ofis/contracts';
import { hataOzeti } from '../../src/renderer/sekmeler/finans/hataOzeti.js';

const h = (zamanMs: number, mesaj = 'Ad çözülemedi'): FinansHataKaydi => ({ zamanMs, kod: 'ag_hatasi', mesaj });

describe('hataOzeti', () => {
  it('son başarılı yenilemeden eski hataları çözülmüş sayar', () => {
    const s = hataOzeti([h(1), h(2, 'HTTP 503'), h(5)], 3);
    expect(s.cozulmus).toBe(2);
    expect(s.gruplar).toEqual([{ kod: 'ag_hatasi', mesaj: 'Ad çözülemedi', zamanMs: 5, adet: 1 }]);
  });

  it('aynı kod ve mesajı tek grupta toplar, en yeni grup önce', () => {
    const s = hataOzeti([h(1), h(4), h(2, 'HTTP 503'), h(3)], null);
    expect(s.cozulmus).toBe(0);
    expect(s.gruplar.map((g) => [g.mesaj, g.adet, g.zamanMs])).toEqual([['Ad çözülemedi', 3, 4], ['HTTP 503', 1, 2]]);
  });

  it('hiç hata yoksa boş döner', () => {
    expect(hataOzeti([], 10)).toEqual({ gruplar: [], cozulmus: 0 });
  });
});

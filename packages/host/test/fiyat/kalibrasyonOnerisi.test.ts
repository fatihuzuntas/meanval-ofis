import { describe, expect, it } from 'vitest';
import type { EmsalOrnegi } from '../../src/fiyat/emsal.js';
import { kalibrasyonOnerisi } from '../../src/fiyat/kalibrasyonOnerisi.js';
import { testKatalogu } from './ortak.js';

const katalog = testKatalogu();
const ornek = (birimKurus: number, kalem: EmsalOrnegi['kalem'] = 'yeni_sayfa', karmasiklik: EmsalOrnegi['karmasiklik'] = 'orta'): EmsalOrnegi =>
  ({ kalem, karmasiklik, birimKurus, ref: `r${birimKurus}` });

describe('aylık kalibrasyon önerisi', () => {
  it('en az 3 örnek kuralı: iki örnekle öneri yok', () => {
    expect(kalibrasyonOnerisi(katalog, [ornek(1_000_000), ornek(1_100_000)])).toBeNull();
  });

  it('medyan 500 bp altında saparsa öneri yok; üstünde hücre öneriye girer, katalog yeni sürüm olur', () => {
    expect(kalibrasyonOnerisi(katalog, [ornek(820_000), ornek(830_000), ornek(810_000)])).toBeNull();
    const r = kalibrasyonOnerisi(katalog, [ornek(900_000), ornek(860_000), ornek(900_000)]);
    expect(r?.hucreler).toEqual([{ kalem: 'yeni_sayfa', karmasiklik: 'orta', mevcutKurus: 800_000, oneriKurus: 900_000, ornekAdedi: 3 }]);
    expect(r?.katalog.surum).toBe(2);
    expect(r?.katalog.hucreler.find((h) => h.kalem === 'yeni_sayfa' && h.karmasiklik === 'orta')).toMatchObject({ birimKurus: 900_000, kaynak: 'emsal' });
    expect(katalog.hucreler.find((h) => h.kalem === 'yeni_sayfa' && h.karmasiklik === 'orta')?.birimKurus).toBe(800_000);
  });

  it('boş hücre üç örnekle dolar', () => {
    const r = kalibrasyonOnerisi(katalog, [1, 2, 3].map(() => ornek(1_200_000, 'yonetim_paneli')));
    expect(r?.hucreler).toEqual([{ kalem: 'yonetim_paneli', karmasiklik: 'orta', mevcutKurus: null, oneriKurus: 1_200_000, ornekAdedi: 3 }]);
  });
});

import { describe, expect, it } from 'vitest';
import { emsalMedyani, emsalOrnekleri } from '../../src/fiyat/emsal.js';
import { AN_2025, kabulKarari, testKatalogu } from './ortak.js';

const katalog = testKatalogu();

describe('emsal kuralı', () => {
  it('yalnız kabul edilmiş, tek kalemli, asgarisiz ve aciliyetsiz kararlar; birim = onaylanan ÷ adet', () => {
    const ornekler = emsalOrnekleri([
      kabulKarari({ onaylananKurus: 1_800_000 }, { kalem: 'yeni_sayfa', adet: 2, karmasiklik: 'orta' }),
      kabulKarari({ musteriSonucu: 'red' }),
      kabulKarari({ musteriSonucu: null }),
      kabulKarari({ onaylananKurus: null }),
      kabulKarari({ girdi: { kalemler: [{ kalem: 'form', adet: 1, karmasiklik: 'orta' }, { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }], acil: false } }),
      kabulKarari({ girdi: { kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }], acil: true } }),
      kabulKarari({ paraBirimi: 'USD' }),
    ], katalog);
    expect(ornekler.map((o) => [o.kalem, o.karmasiklik, o.birimKurus])).toEqual([['yeni_sayfa', 'orta', 900_000]]);
    const asgari = kabulKarari();
    asgari.sonuc = { ...asgari.sonuc, asgariUygulandi: true };
    expect(emsalOrnekleri([asgari], katalog)).toEqual([]);
  });

  it('yıl çarpanı: çarpanlı emsal taşınır, çarpansız sayılmaz', () => {
    const gecenYil = kabulKarari({ onaylananKurus: 1_000_000, kararAt: AN_2025, olusturmaAt: AN_2025 });
    expect(emsalOrnekleri([gecenYil], katalog).map((o) => o.birimKurus)).toEqual([1_200_000]);
    const carpansiz = testKatalogu((g) => { g.yilCarpanlari = {}; });
    expect(emsalOrnekleri([gecenYil], carpansiz)).toEqual([]);
    const ikiYilOnce = kabulKarari({ kararAt: Date.parse('2024-06-01T09:00:00.000Z') });
    expect(emsalOrnekleri([ikiYilOnce], katalog)).toEqual([]);
  });

  it('emsal medyanı hücre başına', () => {
    const ornekler = emsalOrnekleri([800_000, 900_000, 1_100_000].map((t) => kabulKarari({ onaylananKurus: t })), katalog);
    expect(emsalMedyani(ornekler, 'yeni_sayfa', 'orta')).toEqual({ adet: 3, medyanKurus: 900_000 });
    expect(emsalMedyani(ornekler, 'form', 'orta')).toEqual({ adet: 0, medyanKurus: null });
  });
});

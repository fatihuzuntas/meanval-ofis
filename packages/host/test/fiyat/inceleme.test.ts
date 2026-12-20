// Dalga 5 inceleme bulgularının regresyonları: paket indirimi emsali, taşma ve sıfır oran, asgari bayrağı,
// efor bandı sınırı. Tutarlar yalnız test kalibrasyonudur.
import { describe, expect, it } from 'vitest';
import { hucreBandi } from '../../src/fiyat/bant.js';
import { emsalMedyani, emsalOrnekleri } from '../../src/fiyat/emsal.js';
import { kalibrasyonOnerisi } from '../../src/fiyat/kalibrasyonOnerisi.js';
import { hucreleriTuret, katalogOner } from '../../src/fiyat/katalogOner.js';
import { fiyatHesapla } from '../../src/fiyat/motor.js';
import { kabulKarari, tekKalem, testKalibrasyonu, testKatalogu } from './ortak.js';

describe('fiyat inceleme regresyonları', () => {
  it('paket indirimli kararlar emsal sayılmaz, medyanı ve üç örnek eşiğini etkilemez', () => {
    const katalog = testKatalogu();
    const paket = [1, 2, 3].map(() => kabulKarari({ onaylananKurus: 400_000, duzeltmeEtiketi: 'paket_indirimi' }));
    expect(emsalOrnekleri(paket, katalog)).toEqual([]);
    expect(kalibrasyonOnerisi(katalog, emsalOrnekleri(paket, katalog))).toBeNull();
    const karisik = emsalOrnekleri([...paket, kabulKarari({ onaylananKurus: 900_000 })], katalog);
    expect(emsalMedyani(karisik, 'yeni_sayfa', 'orta')).toEqual({ adet: 1, medyanKurus: 900_000 });
  });

  it('güvenli tamsayıyı aşan emsal ve senaryo cevabı hesabı durdurmaz', () => {
    const katalog = testKatalogu();
    const dev = kabulKarari({ onaylananKurus: Number.MAX_SAFE_INTEGER, kararAt: Date.parse('2025-06-01T09:00:00.000Z') });
    expect(() => emsalOrnekleri([dev], katalog)).not.toThrow();
    expect(emsalOrnekleri([dev], katalog)).toEqual([]);
    const g = testKalibrasyonu();
    expect(katalogOner({ ...g, cevaplar: { ...g.cevaplar, R02: 1_000_000_000_000 } })).toMatchObject({ tur: 'oneri' });
  });

  it('sıfıra yuvarlanan oran türetilemez; ters zincir sıfıra bölmez', () => {
    const g = testKalibrasyonu();
    // basit 100.000, orta 1 kuruş: oran sıfıra yuvarlanır ve atılır.
    const cevaplar = { ...g.cevaplar, R01: 100_000, R02: 1 };
    expect(() => hucreleriTuret({ ...g, cevaplar })).not.toThrow();
    const bul = (kalem: string, k: string) => hucreleriTuret({ ...g, cevaplar }).find((h) => h.kalem === kalem && h.karmasiklik === k);
    expect(bul('form', 'basit')).toMatchObject({ birimKurus: null, kaynak: 'yok' });
    expect(katalogOner({ ...g, cevaplar })).toMatchObject({ tur: 'oneri' });
  });

  it('asgari bedel yuvarlamadan sonra tutarı üst basamağa taşıyınca da işaretlenir', () => {
    const temel = testKatalogu();
    // Ham 104, asgari 103, en yakın 10: asgarisiz sonuç 100 olurdu, asgari onu 110'a taşır.
    const katalog = {
      ...temel, asgariEkIsKurus: 103, yuvarlamaKurus: 10, yuvarlamaYonu: 'en_yakin' as const,
      hucreler: temel.hucreler.map((h) => (h.kalem === 'yeni_sayfa' && h.karmasiklik === 'basit' ? { ...h, birimKurus: 104 } : h)),
    };
    const r = fiyatHesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit' }), katalog, []);
    expect(r).toMatchObject({ tur: 'fiyat', onerilenKurus: 110, asgariUygulandi: true });
  });

  it('efor bandı yarı açık sınırı yuvarlanmış süreyle değil doğrudan karşılaştırılır', () => {
    // 5.960 kuruş, saatlik 6.000: 59,6 dakika ilk bantta kalır; tam 60 dakika sonraki banda geçer.
    expect(hucreBandi(5_960, 6_000)).not.toBe(hucreBandi(6_000, 6_000));
    expect(hucreBandi(5_999, 6_000)).toBe(hucreBandi(5_960, 6_000));
  });
});

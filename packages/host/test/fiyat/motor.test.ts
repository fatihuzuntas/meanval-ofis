import { FiyatSonucuSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { fiyatHesapla } from '../../src/fiyat/motor.js';
import { tekKalem, testKatalogu } from './ortak.js';

const katalog = testKatalogu();

describe('fiyat motoru', () => {
  it('asgari ek iş bedeli null: taban uygulanmaz', () => {
    const tabansiz = testKatalogu((g) => { g.asgariEkIsKurus = null; });
    const r = fiyatHesapla(tekKalem({ kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit' }), tabansiz, []);
    expect(r).toMatchObject({ tur: 'fiyat', onerilenKurus: 50_000, asgariUygulandi: false });
  });

  it('asgari null ve en yakına yuvarlamada sıfıra düşen sınır bir basamağa çıkar; sonuç şemadan geçer', () => {
    const k = testKatalogu((g) => {
      g.asgariEkIsKurus = null; g.saatlikKurus = 70_000; g.yuvarlamaKurus = 100_000; g.yuvarlamaYonu = 'en_yakin';
    });
    const r = fiyatHesapla(tekKalem({ kalem: 'diger', adet: 1, karmasiklik: 'basit', eforBandi: 'b1' }), k, []);
    expect(r).toMatchObject({ tur: 'fiyat', onerilenKurus: 100_000, altKurus: 100_000 });
    expect(FiyatSonucuSemasi.safeParse(r).success).toBe(true);
  });

  it('kalibrasyonsuz motor fiyat üretmez', () => {
    expect(fiyatHesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }), null, [])).toEqual({ tur: 'kalibrasyon_gerekli' });
  });

  it('emsalsiz dolu hücre: satır = adet × birim, alt/üst banttan, dayanak kataloglu', () => {
    const r = fiyatHesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 2, karmasiklik: 'orta' }), katalog, []);
    expect(r).toMatchObject({
      tur: 'fiyat', katalogSurumu: 1, paraBirimi: 'TRY', onerilenKurus: 1_600_000, altKurus: 1_600_000, ustKurus: 3_200_000,
      asgariUygulandi: false, aciliyetKurus: null, emsalAdedi: 0, dayanak: 'kataloglu',
    });
    if (r.tur !== 'fiyat') return;
    expect(r.satirlar).toEqual([{
      kalem: 'yeni_sayfa', adet: 2, karmasiklik: 'orta', eforBandi: 'b5', birimKurus: 800_000, satirKurus: 1_600_000,
      altKurus: 1_600_000, ustKurus: 3_200_000, dayanak: 'kataloglu', emsalAdedi: 0, emsalMedyaniKurus: null,
    }]);
  });

  it('aynı girdi aynı fiyat (kalem sırası değişse de)', () => {
    const a = { kalem: 'form', adet: 1, karmasiklik: 'orta' } as const;
    const b = { kalem: 'yeni_sayfa', adet: 3, karmasiklik: 'basit' } as const;
    const ab = fiyatHesapla({ kalemler: [a, b], acil: false }, katalog, []);
    expect(fiyatHesapla({ kalemler: [b, a], acil: false }, katalog, [])).toEqual(ab);
    expect(ab).toMatchObject({ onerilenKurus: 1_800_000 });
  });

  it('iş tabanı: asgari bedel uygulanır ve işaretlenir; alt ve üst de tabana çekilir', () => {
    expect(fiyatHesapla(tekKalem({ kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit' }), katalog, [])).toMatchObject({
      onerilenKurus: 300_000, altKurus: 300_000, ustKurus: 300_000, asgariUygulandi: true,
    });
  });

  it('boş hücre ve diğer: efor bandı zorunlu; bandın orta noktası, dayanak yalnız efor', () => {
    expect(fiyatHesapla({ kalemler: [
      { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }, { kalem: 'yonetim_paneli', adet: 1, karmasiklik: 'orta' },
      { kalem: 'diger', adet: 1, karmasiklik: 'basit' },
    ], acil: false }, katalog, [])).toEqual({ tur: 'hata', kod: 'efor_gerekli', satirlar: [1, 2] });
    const r = fiyatHesapla(tekKalem({ kalem: 'yonetim_paneli', adet: 1, karmasiklik: 'orta', eforBandi: 'b3' }), katalog, []);
    expect(r).toMatchObject({ onerilenKurus: 300_000, altKurus: 300_000, ustKurus: 400_000, dayanak: 'yalniz_efor' });
    const karma = fiyatHesapla({ kalemler: [
      { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }, { kalem: 'diger', adet: 1, karmasiklik: 'orta', eforBandi: 'b4' },
    ], acil: false }, katalog, []);
    // 800.000 + orta nokta 360 dk × 1000 TL/saat; kartın dayanağı en zayıf satırınki.
    expect(karma).toMatchObject({ onerilenKurus: 1_400_000, dayanak: 'yalniz_efor' });
  });

  it('aciliyet: yalnız acil ve katalogda tanımlıysa ayrı satır; tanımsızsa hata', () => {
    const acil = tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }, true);
    expect(fiyatHesapla(acil, katalog, [])).toMatchObject({ aciliyetKurus: 400_000, onerilenKurus: 1_200_000, ustKurus: 2_400_000 });
    const aciliyetsiz = testKatalogu((g) => { g.aciliyetBp = null; });
    expect(fiyatHesapla(acil, aciliyetsiz, [])).toEqual({ tur: 'hata', kod: 'aciliyet_tanimsiz' });
  });

  it('yuvarlama yönü ve basamak sonda uygulanır', () => {
    const yukari = testKatalogu((g) => { g.yuvarlamaYonu = 'yukari'; g.yuvarlamaKurus = 250_000; });
    expect(fiyatHesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }), yukari, [])).toMatchObject({ onerilenKurus: 1_000_000 });
    const yakin = testKatalogu((g) => { g.yuvarlamaKurus = 300_000; });
    expect(fiyatHesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }), yakin, [])).toMatchObject({ onerilenKurus: 900_000 });
  });

  it('emsal medyanı fiyatı değiştirmez; satır dayanağı emsalli olur', () => {
    const emsaller = [700_000, 1_000_000].map((b, i) => ({ kalem: 'yeni_sayfa' as const, karmasiklik: 'orta' as const, birimKurus: b, ref: `r${i}` }));
    const r = fiyatHesapla(tekKalem({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' }), katalog, emsaller);
    expect(r).toMatchObject({ onerilenKurus: 800_000, emsalAdedi: 2, dayanak: 'emsalli', satirlar: [{ emsalMedyaniKurus: 850_000 }] });
  });
});

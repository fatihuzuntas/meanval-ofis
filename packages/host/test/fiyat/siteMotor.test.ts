// Yeni site bedeli motoru. Tutarlar yalnız test kalibrasyonudur (Kullanıcının 25 Kas taslağına benzer): 700 TL/sa,
// panelsiz 10.000–40.000, panelli 30.000–80.000, 500 TL'ye yukarı yuvarlama.
import type { FiyatGirdisi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { siteFiyatHesapla } from '../../src/fiyat/siteMotor.js';
import { testKatalogu } from './ortak.js';

const katalog = testKatalogu((g) => {
  g.saatlikKurus = 70_000;
  g.yuvarlamaKurus = 50_000;
  g.yuvarlamaYonu = 'yukari';
  g.asgariEkIsKurus = null;
  g.cevaplar = {};
  g.siteBantlari = { backendsiz: { altKurus: 1_000_000, ustKurus: 4_000_000 }, backendli: { altKurus: 3_000_000, ustKurus: 8_000_000 } };
});
type Kalem = FiyatGirdisi['kalemler'][number];
const diger = (eforBandi: Kalem['eforBandi'], adet = 1): Kalem => ({ kalem: 'diger', adet, karmasiklik: 'orta', ...(eforBandi ? { eforBandi } : {}) });

describe('site fiyat motoru', () => {
  it('katalog yoksa sonuç yok', () => {
    expect(siteFiyatHesapla({ backend: 'yok', kalemler: [] }, null)).toBeNull();
  });

  it('kalemsiz: bant ortası (panelsiz 25.000, panelli 55.000)', () => {
    expect(siteFiyatHesapla({ backend: 'yok', kalemler: [] }, katalog)).toMatchObject({
      onerilenKurus: 2_500_000, dayanak: 'bant_ortasi', bantAltKurus: 1_000_000, bantUstKurus: 4_000_000, eforKurus: null,
      eforAltDk: null, eksikEforSatirlari: [], saatlikKurus: 70_000, paraBirimi: 'TRY', kdvOraniBp: null,
    });
    expect(siteFiyatHesapla({ backend: 'var', kalemler: [] }, katalog)?.onerilenKurus).toBe(5_500_000);
  });

  it('efor bant içinde: 21 saat × 700 = 14.700 → 15.000 (efor)', () => {
    const r = siteFiyatHesapla({ backend: 'yok', kalemler: [diger('b5'), diger('b4'), diger('b3')] }, katalog);
    expect(r).toMatchObject({ eforKurus: 1_470_000, onerilenKurus: 1_500_000, dayanak: 'efor', eforAltDk: 840, eforUstDk: 1_680 });
    expect(r?.satirlar[0]).toEqual({ kalem: 'diger', adet: 1, karmasiklik: 'orta', eforBandi: 'b5', eforKurus: 840_000 });
  });

  it('efor bandın altında taban, üstünde tavan', () => {
    // 6 saat = 4.200 → 10.000; 4 × 56 saat = 156.800 → 40.000.
    expect(siteFiyatHesapla({ backend: 'yok', kalemler: [diger('b4')] }, katalog))
      .toMatchObject({ onerilenKurus: 1_000_000, dayanak: 'bant_tabani', eforKurus: 420_000 });
    expect(siteFiyatHesapla({ backend: 'yok', kalemler: [diger('b7', 4)] }, katalog))
      .toMatchObject({ onerilenKurus: 4_000_000, dayanak: 'bant_tavani' });
  });

  it('efor çözülemeyen satır varsa bant ortası ve eksik satır listesi', () => {
    const r = siteFiyatHesapla({ backend: 'yok', kalemler: [diger('b4'), diger(undefined), { kalem: 'form', adet: 1, karmasiklik: 'orta' }] }, katalog);
    expect(r).toMatchObject({ onerilenKurus: 2_500_000, dayanak: 'bant_ortasi', eksikEforSatirlari: [1, 2], eforKurus: null });
  });

  it('yuvarlama sonra kırpma: öneri hep bant içinde', () => {
    const tuhaf = { ...katalog, siteBantlari: { ...katalog.siteBantlari, backendsiz: { altKurus: 1_000_000, ustKurus: 4_020_000 } } };
    expect(siteFiyatHesapla({ backend: 'yok', kalemler: [diger('b7', 4)] }, tuhaf)?.onerilenKurus).toBe(4_020_000);
    const ortasi = siteFiyatHesapla({ backend: 'yok', kalemler: [] }, tuhaf);
    expect(ortasi?.onerilenKurus).toBe(2_550_000);
  });
});

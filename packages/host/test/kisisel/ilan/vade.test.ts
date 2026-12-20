import { describe, expect, it } from 'vitest';
import { GUN_MS, SONRA_ERTELEME_MS, vadeDurumu } from '../../../src/kisisel/ilan/vade.js';

const BASLANGIC = Date.UTC(2026, 10, 1, 9, 0, 0);

describe('vadeDurumu', () => {
  it('ilk kullanımda (geçmiş yokken) vade gelmiştir ve sonraki null döner', () => {
    expect(vadeDurumu({
      sonTarama: null, ertelendi: null, atlanan: null, aralikGun: 3, simdi: BASLANGIC,
    })).toEqual({ vadesiGeldi: true, sonraki: null });
  });

  it('son taramadan aralikGun geçmeden vade gelmez, tam sınırda gelir', () => {
    const hedef = BASLANGIC + 3 * GUN_MS;
    expect(vadeDurumu({
      sonTarama: BASLANGIC, ertelendi: null, atlanan: null, aralikGun: 3, simdi: hedef - 1,
    })).toEqual({ vadesiGeldi: false, sonraki: hedef });
    expect(vadeDurumu({
      sonTarama: BASLANGIC, ertelendi: null, atlanan: null, aralikGun: 3, simdi: hedef,
    })).toEqual({ vadesiGeldi: true, sonraki: hedef });
  });

  it('"sonra" seçeneği vade zamanını tıklama anından +4 saat ileri taşır', () => {
    const tiklama = BASLANGIC + 4 * GUN_MS;
    const hedef = tiklama + SONRA_ERTELEME_MS;
    expect(vadeDurumu({
      sonTarama: BASLANGIC, ertelendi: tiklama, atlanan: null, aralikGun: 3, simdi: hedef - 1,
    })).toEqual({ vadesiGeldi: false, sonraki: hedef });
    expect(vadeDurumu({
      sonTarama: BASLANGIC, ertelendi: tiklama, atlanan: null, aralikGun: 3, simdi: hedef,
    })).toEqual({ vadesiGeldi: true, sonraki: hedef });
  });

  it('ilk kullanımda "sonra" tıklanırsa +4 saat ertelenir', () => {
    const hedef = BASLANGIC + SONRA_ERTELEME_MS;
    expect(vadeDurumu({
      sonTarama: null, ertelendi: BASLANGIC, atlanan: null, aralikGun: 3, simdi: BASLANGIC + 60_000,
    })).toEqual({ vadesiGeldi: false, sonraki: hedef });
    expect(vadeDurumu({
      sonTarama: null, ertelendi: BASLANGIC, atlanan: null, aralikGun: 3, simdi: hedef,
    })).toEqual({ vadesiGeldi: true, sonraki: hedef });
  });

  it('"atla" seçeneği atlama anından +aralikGun ileri taşır', () => {
    const atlama = BASLANGIC + 5 * GUN_MS;
    const hedef = atlama + 4 * GUN_MS;
    expect(vadeDurumu({
      sonTarama: BASLANGIC, ertelendi: atlama - 1000, atlanan: atlama, aralikGun: 4, simdi: hedef - 1,
    })).toEqual({ vadesiGeldi: false, sonraki: hedef });
    expect(vadeDurumu({
      sonTarama: BASLANGIC, ertelendi: atlama - 1000, atlanan: atlama, aralikGun: 4, simdi: hedef,
    })).toEqual({ vadesiGeldi: true, sonraki: hedef });
  });

  it('yeni bir tarama eski erteleme ve atlama kayıtlarını geçersiz kılar', () => {
    const eskiErteleme = BASLANGIC;
    const yeniTarama = BASLANGIC + GUN_MS;
    const hedef = yeniTarama + 3 * GUN_MS;
    expect(vadeDurumu({
      sonTarama: yeniTarama, ertelendi: eskiErteleme, atlanan: eskiErteleme, aralikGun: 3, simdi: yeniTarama + GUN_MS,
    })).toEqual({ vadesiGeldi: false, sonraki: hedef });
  });
});

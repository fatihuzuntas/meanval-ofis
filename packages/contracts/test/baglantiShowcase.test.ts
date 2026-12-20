import { describe, expect, it } from 'vitest';
import { BaglantiDurumSonucuSemasi } from '../src/baglanti.js';

const taban = {
  telegram: {
    yapilandirma: 'yok', bot: 'yok', botAdi: null, sohbet: 'yok', sohbetEtiketi: null,
    pin: 'yok', dinleme: 'kapali', oturum: 'kapali',
  },
  coolify: [],
};
const sc = { hedef: 'var', okuma: 'var', yazma: 'yok' };

describe('BaglantiDurumSonucu.showcase', () => {
  it('showcase olmadan ve geçerli showcase ile kabul eder', () => {
    expect(BaglantiDurumSonucuSemasi.safeParse(taban).success).toBe(true);
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...taban, showcase: sc }).success).toBe(true);
  });
  it('okunamadi değerini kabul eder', () => {
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...taban, showcase: { ...sc, okuma: 'okunamadi' } }).success).toBe(true);
  });
  it('fazla anahtar, geçersiz enum ve eksik alanı reddeder', () => {
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...taban, showcase: { ...sc, url: 'x' } }).success).toBe(false);
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...taban, showcase: { ...sc, okuma: 'gecersiz' } }).success).toBe(false);
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...taban, showcase: { hedef: 'var', okuma: 'var' } }).success).toBe(false);
  });
});

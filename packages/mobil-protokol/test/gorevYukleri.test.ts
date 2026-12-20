// Google görevi yükleri (telefon → Mac): şema sınırları, sınıf ve sonuç kodları.
import { describe, expect, it } from 'vitest';
import { kimlikUret, SonucKoduSemasi, TelYukSemasi, TUR_SINIFI } from '../src/index.js';

const ID = kimlikUret();

describe('gorev.tamamla / gorev.ekle', () => {
  it.each([
    { tur: 'gorev.tamamla', islemId: ID, gorevId: 'g:AAAAAAAAAAAAAAAAAAAAAA' },
    { tur: 'gorev.ekle', islemId: ID, baslik: 'Süt al' },
    { tur: 'gorev.ekle', islemId: ID, baslik: 'x'.repeat(300), vadeGun: '2026-11-25' },
  ])('kabul: %j', (y) => {
    expect(TelYukSemasi.safeParse(y).success).toBe(true);
  });

  it.each([
    { tur: 'gorev.tamamla', islemId: ID, gorevId: '' },
    { tur: 'gorev.tamamla', islemId: ID, gorevId: 'g'.repeat(65) },
    { tur: 'gorev.tamamla', islemId: ID, gorevId: 'g:1', kaynakId: 'x' },
    { tur: 'gorev.ekle', islemId: ID, baslik: '   ' },
    { tur: 'gorev.ekle', islemId: ID, baslik: 'x'.repeat(301) },
    { tur: 'gorev.ekle', islemId: ID, baslik: 'x', vadeGun: '25.11.2026' },
    { tur: 'gorev.ekle', islemId: ID, baslik: 'x', not: 'y' },
  ])('red: %j', (y) => {
    expect(TelYukSemasi.safeParse(y).success).toBe(false);
  });

  it('başlık kırpılır; iki tür kişisel sınıfta', () => {
    expect(TelYukSemasi.parse({ tur: 'gorev.ekle', islemId: ID, baslik: '  a  ' })).toMatchObject({ baslik: 'a' });
    expect(TUR_SINIFI['gorev.tamamla']).toBe('kisisel');
    expect(TUR_SINIFI['gorev.ekle']).toBe('kisisel');
  });

  it('yeni sonuç kodları', () => {
    for (const kod of ['gorev_yok', 'google_yazma_izni', 'google_hata']) expect(SonucKoduSemasi.safeParse(kod).success).toBe(true);
  });
});

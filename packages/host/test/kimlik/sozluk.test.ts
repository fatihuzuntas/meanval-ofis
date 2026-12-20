import { describe, expect, it } from 'vitest';
import { sozlukKur } from '../../src/kimlik/sozluk.js';

describe('sozlukKur', () => {
  it('yansıma, bağ, proje ve envanter terimlerini katlar ve uzunluk sırasına dizer', () => {
    const sozluk = sozlukKur({
      musteriler: () => [{ ad: 'Işıl', sirket: 'Işıl   Çözüm AŞ', slug: 'isil-cozum' }, { ad: 'İSİL' }],
      baglar: () => [
        { tur: 'proje', deger: 'Yansıma Projesi' },
        { tur: 'repo', deger: 'ekip/bagli-repo' },
        { tur: 'klasor', deger: '/Users/ornek/Özel Klasör/' },
        { tur: 'fqdn', deger: 'Panel.Example.Test' },
        { tur: 'panel', deger: 'Panel Etiketi' },
      ],
      projeler: () => [{ id: 'site24', ad: 'Équipe' }],
      repolar: () => [{ fullName: 'Organizasyon/Arsiv' }],
    });

    expect(Object.fromEntries(sozluk)).toEqual({
      isil: 'MUSTERI', 'isil cozum as': 'MUSTERI', 'isil-cozum': 'MUSTERI', 'isil cozum': 'MUSTERI', isilcozum: 'MUSTERI',
      isilcozumas: 'MUSTERI', cozum: 'MUSTERI', example: 'ALAN',
      'yansima projesi': 'PROJE', 'ekip/bagli-repo': 'REPO', 'bagli-repo': 'REPO',
      'ozel klasor': 'PROJE', 'panel.example.test': 'ALAN', site24: 'PROJE', equipe: 'PROJE',
      'organizasyon/arsiv': 'REPO', arsiv: 'REPO',
    });
    const uzunluklar = [...sozluk.keys()].map((terim) => terim.length);
    expect(uzunluklar).toEqual([...uzunluklar].sort((a, b) => b - a));
  });

  it('boş ve üç karakterden kısa terimleri atlar', () => {
    const sozluk = sozlukKur({
      musteriler: () => [{ ad: 'A', sirket: 'İŞ', slug: '' }, { ad: 'İşı', slug: null }],
      baglar: () => [{ tur: 'klasor', deger: '/tmp/Ö/' }],
      projeler: () => [{ id: ' p ', ad: '  ' }],
      repolar: () => [{ fullName: 'xy' }],
    });
    expect([...sozluk]).toEqual([['isi', 'MUSTERI']]);
  });
});

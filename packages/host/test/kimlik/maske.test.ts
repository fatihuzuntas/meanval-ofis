import { describe, expect, it } from 'vitest';
import { geriCevir, kimlikMaskele, sizintiVarMi } from '../../src/kimlik/maske.js';
import { kimlikKatla, sikiTerimler, sozlukKur } from '../../src/kimlik/sozluk.js';

const sozluk = sozlukKur({
  musteriler: () => [{ ad: 'Işıl', sirket: 'Işıl Rota' }, { ad: 'Rota Teknoloji' }, { ad: 'Équipe' }],
  baglar: () => [], projeler: () => [{ id: 'site24' }], repolar: () => [],
});

describe('kimlikMaskele', () => {
  it('çakışan terimleri bütünüyle alır, sınırları ve ham yazımı korur', () => {
    const maskeli = kimlikMaskele("ISIL   ROTA Teknoloji'nin Equipe\u0301 ekibi ve Işılık", sozluk);
    expect(maskeli.metin).toBe("[MUSTERI_A]'nin [MUSTERI_B] ekibi ve Işılık");
    expect(geriCevir(maskeli.metin, maskeli.esleme)).toBe("ISIL   ROTA Teknoloji'nin Equipe\u0301 ekibi ve Işılık");
  });

  it('rakamlı kimliği önce alır ve eşleşen yazımlara aynı işareti verir', () => {
    const maskeli = kimlikMaskele('site24 ve SİTE24; IŞIL ile isil; 18.450,50 TL', sozluk);
    expect(maskeli.metin).toBe('[PROJE_A] ve [PROJE_A]; [MUSTERI_A] ile [MUSTERI_A]; [tutar gizli]');
    expect(geriCevir(maskeli.metin, maskeli.esleme)).toBe('site24 ve site24; IŞIL ile IŞIL; [tutar gizli]');
    expect(sizintiVarMi(maskeli.metin, sozluk, maskeli.esleme)).toBe(false);
  });

  it('yer tutucular Z sonrasında harfle devam eder, kullanıcı işaretini sahiplenmez', () => {
    const adresler = Array.from({ length: 27 }, (_, i) => `a${i}.example.test`);
    const maskeli = kimlikMaskele(`[MUSTERI_A] Işıl ${adresler.join(' ')}`, sozluk);
    expect(maskeli.metin).toContain('[MUSTERI_A] [MUSTERI_B]');
    expect(maskeli.metin).toContain('[ALAN_Z] [ALAN_AA]');
    expect(geriCevir('[MUSTERI_A] [MUSTERI_B] [ALAN_AB]', maskeli.esleme)).toBe('[MUSTERI_A] Işıl [ALAN_AB]');
    expect(maskeli.metin).not.toMatch(/\p{N}/u);
  });

  it('desen önceliğini ve sözlükle örtüşen adresin tamamını korur', () => {
    const ozelSozluk = sozlukKur({
      musteriler: () => [{ ad: 'Delta app.example.test' }],
      baglar: () => [], projeler: () => [], repolar: () => [],
    });
    const metin = 'Delta app.example.test ekip+is@app.example.test https://app.example.test/yol 192.168.1.20';
    const maskeli = kimlikMaskele(metin, ozelSozluk);
    expect(maskeli.metin).toBe('[ALAN_A] [EPOSTA_A] [URL_A] [IP_A]');
    expect(geriCevir(maskeli.metin, maskeli.esleme)).toBe(metin);
  });

  it.each([
    'IŞIL', 'office.example.test', 'x@example.test', '192.168.0.1', '+44 20 7946 0958', '²', 'Ⅻ', '２０２６-１２-０１',
  ])('son kapı %s sızıntısını yakalar', (metin) => {
    expect(sizintiVarMi(metin, sozluk)).toBe(true);
  });
});

describe('gündelik yazımlar (gizlilik incelemesi)', () => {
  const ornek = sozlukKur({
    musteriler: () => [{ ad: 'Ahmet Yılmaz', sirket: 'Yılmaz Mobilya Ltd. Şti.', slug: 'yilmaz-mobilya' }, { ad: 'Site24' }],
    baglar: () => [{ tur: 'fqdn', deger: 'yilmazmobilya.com.tr' }], projeler: () => [], repolar: () => [],
  });
  const siki = sikiTerimler({ ad: 'Ahmet Yılmaz', sirket: 'Yılmaz Mobilya Ltd. Şti.', slug: 'yilmaz-mobilya' }, ['yilmazmobilya.com.tr']);

  it.each([
    'Ahmet Yılmazın sitesine form', 'Yılmaz Mobilya sitesine form', 'Yılmaz Mobilyanın formu', 'Ahmet Bey aradı',
    'Yılmaz Bey aradı', 'yilmaz mobilya', 'yilmaz_mobilya', 'yilmazmobilya', 'yilmazmobilya sitesine',
    'yilmazmobilya nokta com nokta tr', 'yilmazmobilya . com . tr', 'yilmazmobilya[.]com[.]tr', 'Site24e form',
    'Ah​met Yıl­maz aradı', '25.11.2026 tarihine kadar form', '3 gün içinde form lazım',
  ])('%s: ad parçası ve rakam modele gitmez', (metin) => {
    const maskeli = kimlikMaskele(metin, ornek);
    const katli = kimlikKatla(maskeli.metin);
    for (const parca of ['ahmet', 'yilmaz', 'mobilya', 'site2']) expect(katli).not.toContain(parca);
    expect(maskeli.metin).not.toMatch(/\p{N}/u);
    expect(sizintiVarMi(maskeli.metin, ornek, maskeli.esleme, siki)).toBe(false);
  });

  it.each(['Аhmet Yılmaz', 'yılmazmobılya.com'])('son kapı %s yazımını sızıntı sayar', (metin) => {
    expect(sizintiVarMi(metin, ornek, new Map(), siki)).toBe(true);
  });
});

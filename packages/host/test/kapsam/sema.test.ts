import { describe, expect, it } from 'vitest';
import { kapsamSemasiKur, modelCiktisiniSuz } from '../../src/kapsam/sema.js';

const kodlar = ['yeni_sayfa', 'form'] as const;
const kanit = 'Yeni destek sayfası';
const satir = { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta', kanit };

describe('kapsam model çıktısı', () => {
  it('saat, fiyat ve efor sayılarını kökten ve satırdan atar', () => {
    const sonuc = modelCiktisiniSuz({
      kalemler: [{ ...satir, fiyat: 4500, saat: 6, efor: 4, hours: 9, price: 1100, sure: 50 }],
      tutar: 9000, ucret: 8500, modelNotu: { fiyat: 5 },
    }, kanit, kodlar);
    expect(sonuc).toEqual({ kalemler: [satir], sorular: [], atilanAdet: 9 });
  });

  it('geçersiz satırları kırpmadan atar ve kanıtı birebir arar', () => {
    const sonuc = modelCiktisiniSuz({ kalemler: [
      { ...satir, kalem: 'uydurma' }, { ...satir, adet: 21 }, { ...satir, adet: 0 },
      { ...satir, adet: 1.5 }, { ...satir, adet: '2' }, { ...satir, karmasiklik: 'zor' },
      { ...satir, kanit: 'yeni destek sayfası' }, { ...satir, kanit: ' ' },
      { ...satir, belirsizlik: 'x'.repeat(301) }, null, { ...satir, adet: 20 },
    ] }, kanit, kodlar);
    expect(sonuc).toEqual({ kalemler: [{ ...satir, adet: 20 }], sorular: [], atilanAdet: 0 });
  });

  it('serbest metinde fiyatı, sayı sözcüğünü ve korunan tarih rakamlarını gizler', () => {
    const sonuc = modelCiktisiniSuz({
      kalemler: [{ ...satir, belirsizlik: '[PROJE_A] için 5 sayfa mı 4500 mü' }],
      sorular: ['Elli seçenek mi?', '2026-11-25 tarihi mi?'],
    }, kanit, kodlar);
    expect(sonuc?.kalemler[0]?.belirsizlik).toContain('[PROJE_A]');
    expect(sonuc?.sorular[0]).toBe('[tutar gizli] seçenek mi?');
    expect(JSON.stringify([sonuc?.sorular, sonuc?.kalemler[0]?.belirsizlik])).not.toMatch(/\p{N}|\bTL\b/u);
  });

  it('süre ya da ücret birimi taşıyan soru ve belirsizlik atılır; güncelleme gibi sözcükler kalır', () => {
    const sonuc = modelCiktisiniSuz({
      kalemler: [{ ...satir, belirsizlik: 'onlarca saat sürebilir' }, { ...satir, belirsizlik: 'Güncelleme kapsamı belirsiz' }],
      sorular: ['about eight hours?', 'Yarımşar gün mü?', 'Hangi şablon?'],
    }, kanit, kodlar);
    expect(sonuc?.kalemler.map((k) => k.belirsizlik)).toEqual([undefined, 'Güncelleme kapsamı belirsiz']);
    expect(sonuc?.sorular).toEqual(['Hangi şablon?']);
  });

  it('kanıt en az üç harf ve sözcük sınırında birebir alıntı olmalı', () => {
    const metin = 'iletişim formu ve destek sayfası';
    const sonuc = modelCiktisiniSuz({ kalemler: [
      { ...satir, kanit: 'i' }, { ...satir, kanit: 'tişim for' }, { ...satir, kanit: 'destek sayfası' },
    ] }, metin, kodlar);
    expect(sonuc?.kalemler.map((k) => k.kanit)).toEqual(['destek sayfası']);
  });

  it('zarf ve şema sınırlarını uygular', () => {
    const sema = kapsamSemasiKur(kodlar);
    expect(sema.safeParse({ kalemler: [satir] }).success).toBe(true);
    expect(sema.safeParse({ kalemler: [{ ...satir, kalem: 'diger' }] }).success).toBe(false);
    for (const ham of [{}, [], { kalemler: Array(21).fill(satir) }, { kalemler: [], sorular: ['x'.repeat(301)] },
      { kalemler: [], sorular: ['a', 'b', 'c', 'd'] }]) {
      expect(modelCiktisiniSuz(ham, kanit, kodlar)).toBeNull();
    }
  });
});

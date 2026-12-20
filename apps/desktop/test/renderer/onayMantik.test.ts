// Onay kutusu saf mantığı: kuruş ayrıştırma, yüzde bölme, girdi kurma, aciliyet sırası, reddedilebilirlik.
import { describe, expect, it } from 'vitest';
import type { OneriKarti } from '@ofis/contracts';
import {
  acikToplam, BOS_FORM, girdiOlustur, kartEylemleri, kartSirasi, kurusMetni, paraEtiketi, reddedilebilir, tutarKurusu, yuzdeBazPuani,
  yuzdeyleBol,
} from '../../src/renderer/sekmeler/onay/onayMantik.js';

function kart(id: number, veri: unknown): OneriKarti {
  return { id, tur: (veri as { tur: string }).tur, veri } as unknown as OneriKarti;
}
const D = { donemBaslangic: '2026-01-05', donemBitis: '2027-01-05' };
const ihlal = kart(5, { tur: 'yillik_ucret_ihlali', eylem: 'showcase_erteleme', eylemler: ['showcase_erteleme'], kod: 'bakim_yok', kokOnerisi: null, odemeId: null, donemBaslangic: null, donemBitis: null });
const taslak = (id: number, gecikmis: boolean) => kart(id, { tur: 'yenileme_taslagi', eylem: 'showcase_bakim_alacagi', eylemler: ['showcase_bakim_alacagi'], ...D, tutarKurus: null, paraBirimi: 'TRY', fiyatKaynagi: 'yok', gecikmis, adim: 'taslak' });
const tahsilat = kart(2, { tur: 'tahsilat', eylem: 'showcase_odendi', eylemler: ['showcase_odendi', 'showcase_bol'], odemeId: 'x', ...D, tutarKurus: 100001, paraBirimi: 'TRY', vade: '2027-01-05' });
const bag = kart(1, { tur: 'bag_onerisi', eylem: 'yerel_bag' });

describe('tutar ve yüzde', () => {
  it('TL girdisini kuruşa çevirir; sıfır ve geçersizi reddeder', () => {
    expect(tutarKurusu('1.500,50')).toBe(150050);
    expect(tutarKurusu('1500')).toBe(150000);
    // Türkçe binlik ayırıcı: "1.500" bin beş yüz TL, 1,50 TL değil.
    expect(tutarKurusu('1.500')).toBe(150000);
    expect(tutarKurusu('1.234.567')).toBe(123456700);
    expect(tutarKurusu('1.50')).toBe(150);
    expect(tutarKurusu('0')).toBeNull();
    expect(tutarKurusu('abc')).toBeNull();
    expect(kurusMetni(150005)).toBe('1500,05');
  });
  it('yüzde bölmede yuvarlama farkı kalana gider ve toplam korunur', () => {
    const b = yuzdeyleBol(100001, yuzdeBazPuani('33,33') ?? 0);
    expect(b).toEqual({ ilk: 33330, kalan: 66671 });
    expect(b!.ilk + b!.kalan).toBe(100001);
    expect(yuzdeyleBol(1, 5000)).toBeNull();
    expect(yuzdeyleBol(100, 1)).toBeNull();
    expect(yuzdeBazPuani('100')).toBeNull();
    expect(yuzdeBazPuani('0')).toBeNull();
  });
  it('çok büyük toplamda taşmadan böler', () => {
    const t = 9_000_000_000_000_000;
    const b = yuzdeyleBol(t, 5000);
    expect(b).toEqual({ ilk: t / 2, kalan: t / 2 });
  });
});

describe('girdiOlustur', () => {
  it('ödendi: dekont boşsa null, tarih zorunlu', () => {
    expect(girdiOlustur('showcase_odendi', { ...BOS_FORM, tarih: '2027-01-04' }, null)).toEqual({ ok: true, girdi: { eylem: 'showcase_odendi', tarih: '2027-01-04', dekont: null } });
    expect(girdiOlustur('showcase_odendi', BOS_FORM, null).ok).toBe(false);
  });
  it('kısmi tahsilat: tutar ve yüzde yolu; ilk parça toplamdan küçük olmalı', () => {
    expect(girdiOlustur('showcase_bol', { ...BOS_FORM, ilk: '500,50' }, 150050)).toEqual({ ok: true, girdi: { eylem: 'showcase_bol', ilkKurus: 50050 } });
    expect(girdiOlustur('showcase_bol', { ...BOS_FORM, bolKip: 'yuzde', yuzde: '50' }, 100001)).toEqual({ ok: true, girdi: { eylem: 'showcase_bol', ilkKurus: 50000 } });
    expect(girdiOlustur('showcase_bol', { ...BOS_FORM, ilk: '2000' }, 150050).ok).toBe(false);
  });
  it('erteleme gerekçesi 3 karakterden kısa olamaz; taslak tutarı gerekli', () => {
    expect(girdiOlustur('showcase_erteleme', { ...BOS_FORM, bitis: '2027-03-01', gerekce: 'ab' }, null).ok).toBe(false);
    expect(girdiOlustur('showcase_bakim_alacagi', BOS_FORM, null).ok).toBe(false);
    expect(girdiOlustur('showcase_bakim_alacagi', { ...BOS_FORM, tutar: '1500,50' }, null)).toEqual({ ok: true, girdi: { eylem: 'showcase_bakim_alacagi', tutar: 150050 } });
  });
  it('düzeltme: ikisi de boşsa hata; yalnız kök kabul', () => {
    expect(girdiOlustur('showcase_bakim_duzelt', BOS_FORM, null).ok).toBe(false);
    expect(girdiOlustur('showcase_bakim_duzelt', { ...BOS_FORM, kok: '2025-01-05' }, null)).toEqual({ ok: true, girdi: { eylem: 'showcase_bakim_duzelt', kok: '2025-01-05' } });
  });
});

describe('sıra ve eylemler', () => {
  it('önce en acil, sonra ihlal, gecikmiş taslak, tahsilat, taslak, eski kartlar', () => {
    const sira = kartSirasi([bag, taslak(7, false), tahsilat, taslak(6, true), ihlal], null).map((k) => k.id);
    expect(sira).toEqual([5, 6, 2, 7, 1]);
    expect(kartSirasi([bag, ihlal], 1).map((k) => k.id)).toEqual([1, 5]);
  });
  it('ihlal, taslak ve tahsilat reddedilemez; eylem listesi yalnız bakım kartında', () => {
    expect(reddedilebilir(ihlal)).toBe(false);
    expect(reddedilebilir(taslak(8, false))).toBe(false);
    expect(reddedilebilir(tahsilat)).toBe(false);
    expect(reddedilebilir(bag)).toBe(true);
    expect(kartEylemleri(bag)).toEqual([]);
    expect(kartEylemleri(tahsilat)).toEqual(['showcase_odendi', 'showcase_bol']);
  });
  it('rozet toplamı tüm türleri sayar', () => {
    expect(acikToplam({ kesif_farki: 1, sahiplik_onerisi: 0, bag_onerisi: 2, yillik_ucret_ihlali: 3, yenileme_taslagi: 1, fiyat: 0, tahsilat: 1, fatura_taslagi: 1, fatura_kesim: 1 })).toBe(10);
    expect(acikToplam(undefined)).toBe(0);
  });
});

describe('para birimi ve dahil bitiş', () => {
  it('form etiketi kartın para birimini taşır', () => {
    expect(paraEtiketi(tahsilat)).toBe('TL');
    expect(paraEtiketi(kart(9, { tur: 'tahsilat', paraBirimi: 'USD' }))).toBe('USD');
    expect(paraEtiketi(ihlal)).toBe('satırın para birimi');
  });
  it('düzeltmede dahil bitiş yalnız kökle gider', () => {
    expect(girdiOlustur('showcase_bakim_duzelt', { ...BOS_FORM, dahilBitis: '2026-01-05', tutar: '10' }, null)).toMatchObject({ ok: false });
    expect(girdiOlustur('showcase_bakim_duzelt', { ...BOS_FORM, kok: '2025-01-05', dahilBitis: '2026-01-05' }, null)).toEqual({
      ok: true, girdi: { eylem: 'showcase_bakim_duzelt', kok: '2025-01-05', dahilBitis: '2026-01-05' },
    });
  });
});

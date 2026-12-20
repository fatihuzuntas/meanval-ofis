// @vitest-environment jsdom
// Canlı tur 5 bulgu 8: hizmet etiketi alan adıyla aynıyken satır "kanarya-alanadi.com.tr · kanarya-alanadi.com.tr"
// diye tekrar ediyordu. Aynıysa alan adı ikinci kez yazılmaz; farklıysa ek olarak kalır.
import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { VadeKalemi, VadeListeSonucu } from '@ofis/contracts';
import { alanAdiEki } from '../../src/renderer/ortak/vadeGosterim.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const bos = () => ({ toplamKurus: 0, adet: 0 });
const toplam = { TRY: bos(), USD: bos(), EUR: bos(), eksikTutarAdedi: 0 };
const yanit = (kalemler: VadeKalemi[]): VadeListeSonucu => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
  toplamlar: { tahsil: toplam, yenile: toplam, ode: toplam }, ipuclari: [],
});
const kalem = (kaynakId: string, etiket: string, alanAdi: string): VadeKalemi => ({
  kaynak: 'customer_service', kaynakId, kurum: 'meanval', tur: 'alan_adi', yon: 'yenile', vade: '2026-12-05',
  kalanGun: 13, dilim: 'gun_8_30', sinif: 'is', etiket, alanAdi,
});

describe('Hizmet etiketi alan adıyla aynıysa tekrar yazılmaz (canlı 5 bulgu 8)', () => {
  it('alanAdiEki: aynı (büyük/küçük harf, www., sondaki nokta, boşluk farkı) → null; farklı → alan adı', () => {
    expect(alanAdiEki('kanarya-alanadi.com.tr', 'kanarya-alanadi.com.tr')).toBeNull();
    expect(alanAdiEki(' Kanarya-AlanAdi.com.tr ', 'www.kanarya-alanadi.com.tr.')).toBeNull();
    expect(alanAdiEki('Müşteri alan adı', 'ornek.com')).toBe('ornek.com');
    expect(alanAdiEki('Hosting', null)).toBeNull();
    expect(alanAdiEki('Hosting', undefined)).toBeNull();
  });

  it('canlı 6 madde 8: host etiketi "Müşteri · alan adı" biçimindeyse alan adı ikinci kez yazılmaz', () => {
    expect(alanAdiEki('KanaryaMusteriAdi · kanarya-alanadi.com.tr', 'kanarya-alanadi.com.tr')).toBeNull();
    expect(alanAdiEki('KanaryaMusteriAdi · Kanarya-AlanAdi.com.tr', 'www.kanarya-alanadi.com.tr')).toBeNull();
    expect(alanAdiEki('KanaryaMusteriAdi · Hosting', 'kanarya-alanadi.com.tr')).toBe('kanarya-alanadi.com.tr');
    // Alan adı yalnız parça olarak eşleşir; içinde geçmesi yetmez.
    expect(alanAdiEki('alt.kanarya-alanadi.com.tr', 'kanarya-alanadi.com.tr')).toBe('kanarya-alanadi.com.tr');
  });

  it('Vadeler satırı aynı alan adını bir kez gösterir, farklı etiketin yanında ek olarak bırakır', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => yanit([
        kalem('s1', 'kanarya-alanadi.com.tr', 'kanarya-alanadi.com.tr'),
        kalem('s2', 'Müşteri alan adı', 'ornek.com'),
        kalem('s3', 'KanaryaMusteriAdi · kanarya-ikinci.com.tr', 'kanarya-ikinci.com.tr'),
      ]),
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    const tablo = await screen.findByRole('table', { name: 'Vade takvimi' });
    expect(tablo.textContent).not.toContain('kanarya-alanadi.com.tr · kanarya-alanadi.com.tr');
    expect(within(tablo).getAllByText(/kanarya-alanadi\.com\.tr/)).toHaveLength(1);
    expect(tablo.textContent).toContain('Müşteri alan adı · ornek.com');
    expect(within(tablo).getAllByText(/kanarya-ikinci\.com\.tr/)).toHaveLength(1);
  });
});

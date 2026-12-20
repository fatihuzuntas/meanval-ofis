import { describe, expect, it } from 'vitest';
import {
  adresSadelestir, ChromeCihaziSemasi, TARAYICI_ARAC_ONEKI, TARAYICI_SUNUCUSU,
  tarayiciAraciMi, tarayiciKisaAd, tarayiciOzetiAyir, tarayiciOzetiKur,
} from '../src/index.js';

describe('tarayıcı yardımcıları', () => {
  it('Chrome MCP önekini tanır ve kısa araç adlarını da korur', () => {
    expect(TARAYICI_SUNUCUSU).toBe('claude-in-chrome');
    expect(TARAYICI_ARAC_ONEKI).toBe('mcp__claude-in-chrome__');
    const tamAd = TARAYICI_ARAC_ONEKI + 'navigate';
    expect(tarayiciAraciMi(tamAd)).toBe(true);
    expect(tarayiciAraciMi('navigate')).toBe(false);
    expect(tarayiciAraciMi('mcp__baska__navigate')).toBe(false);
    expect(tarayiciKisaAd(tamAd)).toBe('navigate');
    expect(tarayiciKisaAd('navigate')).toBe('navigate');
    expect(tarayiciKisaAd('mcp__baska__navigate')).toBe('mcp__baska__navigate');
  });

  it('adresin kullanıcı bilgisi, sorgusu ve parçasını çıkarır', () => {
    const ham = 'https://ornek-kullanici:ornek-parola@example.com:8443/sayfa?oturum=ornek#bolum';
    expect(adresSadelestir(ham)).toBe('https://example.com:8443/sayfa');
    expect(adresSadelestir('http://example.com/sayfa')).toBe('http://example.com/sayfa');
  });

  it.each(['javascript:alert(1)', 'chrome://newtab/', '/goreli', 'https://', ''])('%j adresini reddeder', ham => {
    expect(adresSadelestir(ham)).toBeNull();
  });

  it('sade adresi 300 karakterle sınırlar', () => {
    const adres = 'https://example.com/' + 'a'.repeat(350);
    expect(adresSadelestir(adres + '?sorgu#parca')).toBe(adres.slice(0, 300));
  });

  it('özeti kurar ve adresi son ayraçtan ayırır', () => {
    const eylem = 'Oku · Sayfa';
    const adres = 'https://example.com/sayfa';
    const ozet = tarayiciOzetiKur(eylem, adres);
    expect(ozet).toBe('Oku · Sayfa · https://example.com/sayfa');
    expect(tarayiciOzetiAyir(ozet)).toEqual({ eylem, adres });
    expect(tarayiciOzetiKur(eylem)).toBe(eylem);
    expect(tarayiciOzetiKur(eylem, null)).toBe(eylem);
    expect(tarayiciOzetiAyir(eylem)).toEqual({ eylem, adres: null });
    const sonAlan = 'Oku · https://example.com/ · Bitti';
    expect(tarayiciOzetiAyir(sonAlan)).toEqual({ eylem: sonAlan, adres: null });
  });

  it('opak cihaz kimliğinde uzunluğu ve karakter kümesini doğrular', () => {
    for (const kimlik of ['Abc-1234', 'a'.repeat(64)]) {
      expect(ChromeCihaziSemasi.parse(kimlik)).toBe(kimlik);
    }
    for (const kimlik of ['a'.repeat(7), 'a'.repeat(65), '-abc1234', 'abc_1234']) {
      expect(ChromeCihaziSemasi.safeParse(kimlik).success).toBe(false);
    }
  });
});

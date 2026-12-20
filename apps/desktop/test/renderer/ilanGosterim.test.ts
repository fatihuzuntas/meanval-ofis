import { describe, expect, it } from 'vitest';
import { hataKoduMetni } from '../../src/renderer/durum/hataMetinleri.js';
import {
  ILAN_DURUM_ETIKETLERI, ilanAdresi, ilanHazirlikEksikleri, ilanTarihMetni,
} from '../../src/renderer/sekmeler/Kisisel/ilanGosterim.js';

describe('İlan gösterimi', () => {
  it('başvuruyu beyan olarak etiketler ve yalnız eksik hazırlıkları listeler', () => {
    expect(ILAN_DURUM_ETIKETLERI.basvuruldu).toBe('Başvuruldu (beyan)');
    expect(ilanHazirlikEksikleri({ hesap: true, chrome: true, cv: true })).toEqual([]);
    expect(ilanHazirlikEksikleri({ hesap: false, chrome: true, cv: false })).toEqual([
      'Claude hesabı eksik.', 'CV eksik. Tarama yapılabilir, başvuru adımı atlanır.',
    ]);
  });

  it('zamanı İstanbul saatine çevirir, yoksa veya geçersizse yedek metni gösterir', () => {
    const metin = ilanTarihMetni(Date.UTC(2026, 10, 27, 22));
    expect(metin).toContain('28 Kas 2026');
    expect(metin).toContain('01:00');
    expect(ilanTarihMetni(null, 'yok')).toBe('yok');
    expect(ilanTarihMetni(Number.MAX_SAFE_INTEGER)).toBe('—');
  });

  it.each(['https://kariyer.example/ilan/1', 'https://www.linkedin.com/jobs/view/1'])('kimlik bilgisiz HTTPS adresini gösterir (%s; LinkedIn serbest)', (adres) => {
    expect(ilanAdresi(adres)).toBe(adres);
  });

  it.each([
    'javascript:alert(1)', 'http://kariyer.example/ilan/1', 'https://a:b@kariyer.example/ilan/1',
    'adres-degil',
  ])('güvensiz ve geçersiz adresi gizler (%s)', (adres) => {
    expect(ilanAdresi(adres)).toBeNull();
  });

  it.each(['ilan_kapali', 'chrome_yok', 'chrome_mesgul', 'tarama_suruyor'])('%s için Türkçe hata metni vardır', (kod) => {
    expect(hataKoduMetni(kod)).toBeTruthy();
  });
});

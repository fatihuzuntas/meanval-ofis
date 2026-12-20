import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KesifAgHatasi } from '../../src/ag/kesifKapisi.js';
import { WhoisToplayici, whoisAyristir } from '../../src/kesif/whois.js';

/** 25 Kas 2026 canlı `.tr` whois yanıtı (google.com.tr; CRLF ve UTF-8 olduğu gibi). */
const ORNEK = readFileSync(new URL('./fixtures/whois-tr-ornek.txt', import.meta.url), 'utf8');

describe('.tr whois ayrıştırıcı', () => {
  it('canlı yanıt: bitiş İstanbul gece yarısı, kayıt kuruluşu Registrar bloğundan', () => {
    const a = whoisAyristir(ORNEK, 'google.com.tr');
    expect(a).toEqual({ durum: 'tamam', bitis: '2027-08-21T21:00:00Z', kayitSirketi: expect.stringMatching(/^ODTÜ GELİŞTİRME VAKFI/) });
  });

  it('No match → bulunamadi', () => {
    expect(whoisAyristir('No match found for yok.com.tr\r\n', 'yok.com.tr')).toEqual({ durum: 'bulunamadi' });
  });

  it.each([
    ['bozuk tarih', ORNEK.replace('2027-Aug-22', '2027-Feb-30')],
    ['bilinmeyen ay', ORNEK.replace('2027-Aug-22', '2027-Agu-22')],
    ['bitiş satırı yok', ORNEK.replace(/Expires on.*\n/, '')],
    ['başka alanın yanıtı', ORNEK.replace('** Domain Name: google.com.tr', '** Domain Name: baska.com.tr')],
    ['tanınmayan gövde', 'Rate limit exceeded'],
  ])('%s → gecersiz_yanit', (_ad, metin) => {
    expect(whoisAyristir(metin, 'google.com.tr')).toEqual({ durum: 'hata', hata: 'gecersiz_yanit' });
  });

  it('Registrar bloğu yoksa kayıt kuruluşu null', () => {
    const metin = ORNEK.replace(/\*\* Registrar:[\s\S]*?\*\* Domain Servers:/, '** Domain Servers:');
    expect(whoisAyristir(metin, 'google.com.tr')).toMatchObject({ durum: 'tamam', kayitSirketi: null });
  });
});

describe('WhoisToplayici', () => {
  it('yalnız .tr destekler, kaynak whois', () => {
    const t = new WhoisToplayici({ sorgula: async () => ORNEK });
    expect(t.kaynak).toBe('whois');
    expect(t.destekler('ornek.com.tr')).toBe(true);
    expect(t.destekler('ornek.com')).toBe(false);
  });

  it('kapı hatası kodlu gözleme döner', async () => {
    const t = new WhoisToplayici({ sorgula: async () => { throw new KesifAgHatasi('zaman_asimi', 'x'); } });
    await expect(t.topla('a.com.tr')).resolves.toEqual({ durum: 'hata', bitis: null, kayitSirketi: null, hata: 'zaman_asimi' });
    const tamam = new WhoisToplayici({ sorgula: async () => ORNEK });
    await expect(tamam.topla('google.com.tr')).resolves.toMatchObject({ durum: 'tamam', bitis: '2027-08-21T21:00:00Z', hata: null });
  });
});

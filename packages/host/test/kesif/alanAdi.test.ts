import { describe, expect, it } from 'vitest';
import { adayDisiMi, alanAdiNormalize, kayitliAlan, tld } from '../../src/kesif/alanAdi.js';

describe('alanAdiNormalize', () => {
  it.each([
    ['Ornek.COM.', 'ornek.com'],
    ['  https://www.Ornek.com.tr/yol?x=1 ', 'www.ornek.com.tr'],
    ['http://api.ornek.io:8080', 'api.ornek.io'],
    ['bücher.de', 'xn--bcher-kva.de'],
    ['ornek', null],
    ['https://93.184.216.34/', null],
    ['[::1]', null],
    ['ftp://ornek.com', null],
    ['https://k:s@ornek.com', null],
    ['orn ek.com', null],
    ['', null],
  ])('%s → %s', (girdi, beklenen) => {
    expect(alanAdiNormalize(girdi)).toBe(beklenen);
  });
});

describe('kayitliAlan', () => {
  it.each([
    ['ornek.com', 'ornek.com'],
    ['www.api.ornek.com', 'ornek.com'],
    ['ornek.com.tr', 'ornek.com.tr'],
    ['panel.ornek.com.tr', 'ornek.com.tr'],
    ['okul.k12.tr', 'okul.k12.tr'],
    ['shop.ornek.co.uk', 'ornek.co.uk'],
    ['xn--bcher-kva.de', 'xn--bcher-kva.de'],
    ['com.tr', null],
    ['app.1-2-3-4.sslip.io', null],
    ['proje.vercel.app', null],
    ['site.github.io', null],
    ['makine.local', null],
    ['x.test', null],
    ['localhost', null],
    ['ornek.example', null],
  ])('%s → %s', (fqdn, beklenen) => {
    expect(kayitliAlan(fqdn)).toBe(beklenen);
  });

  it('tld ve aday dışı', () => {
    expect(tld('a.ornek.com.tr')).toBe('tr');
    expect(adayDisiMi('vercel.app')).toBe(true);
    expect(adayDisiMi('ornek.app')).toBe(false);
  });
});

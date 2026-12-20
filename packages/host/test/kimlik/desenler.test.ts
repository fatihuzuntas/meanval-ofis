import { describe, expect, it } from 'vitest';
import { kimlikDesenleriniBul } from '../../src/kimlik/desenler.js';

const eslesmeler = (metin: string) => [...kimlikDesenleriniBul(metin)].map(({ tur, bas, son }) => [tur, metin.slice(bas, son)]);

describe('kimlikDesenleriniBul', () => {
  it.each([
    ['URL', '(https://sub.example.test/musteri?q=ozel).', 'https://sub.example.test/musteri?q=ozel'],
    ['URL', 'portal.example.test/ozel', 'portal.example.test/ozel'],
    ['URL', '//sub.example.test/ozel', '//sub.example.test/ozel'],
    ['EPOSTA', 'başvuru.ekip+iş@www.example.test,', 'başvuru.ekip+iş@www.example.test'],
    ['ALAN', 'Panel.örnek.com.tr.', 'Panel.örnek.com.tr'],
    ['ALAN', 'alt.xn--rnek-4qa.test', 'alt.xn--rnek-4qa.test'],
    ['TELEFON', '0 (532) 123 45 67', '0 (532) 123 45 67'],
    ['TELEFON', '(0212) 777-88-99', '(0212) 777-88-99'],
    ['TELEFON', '+44 (20) 7946 0958', '+44 (20) 7946 0958'],
    ['TELEFON', '0049 30 123456', '0049 30 123456'],
    ['IP', 'Adres 192.168.100.25.', '192.168.100.25'],
  ])('%s desenini yakalar', (tur, girdi, deger) => {
    expect(eslesmeler(girdi)).toContainEqual([tur, deger]);
  });

  it('geçersiz IPv4 ve ondalık tutarı kimlik olarak almaz', () => {
    expect(eslesmeler('999.999.999.999 veya 1834.50')).toEqual([]);
  });
});

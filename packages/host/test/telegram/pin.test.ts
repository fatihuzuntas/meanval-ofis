import { expect, it } from 'vitest';
import { PIN_OZETI_DESENI, pinBicimiGecerli, pinDogrula, pinOzetiUret } from '../../src/telegram/pin.js';

const PIN = '0123';
const OZET = pinOzetiUret(PIN, n => Buffer.alloc(n));

it('Keychain satırına uygun scrypt özeti üretir ve PIN doğrular', () => {
  expect(OZET).toMatch(/^s1\.32768\.8\.1\./);
  expect(OZET).toMatch(PIN_OZETI_DESENI);
  expect(OZET).toMatch(/^[A-Za-z][A-Za-z0-9._-]*$/);
  expect(pinDogrula(PIN, OZET)).toBe(true);
  expect(pinDogrula('0124', OZET)).toBe(false);
});

it.each(['123', '1234567890123', '12a4', '1234\n'])('geçersiz PIN biçimini reddeder (%j)', pin => {
  expect(pinBicimiGecerli(pin)).toBe(false);
  expect(() => pinOzetiUret(pin)).toThrow(RangeError);
  expect(pinDogrula(pin, OZET)).toBe(false);
});

it('bozuk özetleri ve sınır dışı parametreleri reddeder', () => {
  for (const ozet of [
    'bozuk', `${OZET}\n`, OZET.slice(0, -1),
    OZET.replace('.32768.', '.2097152.'), OZET.replace('.32768.', '.32767.'),
    OZET.replace('.8.', '.17.'), OZET.replace('.1.', '.5.'),
  ]) {
    expect(pinDogrula(PIN, ozet)).toBe(false);
  }
});

it('aynı PIN için farklı tuz içeren özetler üretir', () => {
  const ilk = pinOzetiUret(PIN);
  const ikinci = pinOzetiUret(PIN);
  expect(ilk.split('.')[4]).not.toBe(ikinci.split('.')[4]);
  expect(pinDogrula(PIN, ilk)).toBe(true);
  expect(pinDogrula(PIN, ikinci)).toBe(true);
});

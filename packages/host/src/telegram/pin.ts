import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PIN_DESENI = /^[0-9]{4,12}$/;
// Son haneler dolgusu atılmış base64url kodlamasına uyar.
export const PIN_OZETI_DESENI = /^s1\.([1-9][0-9]{0,6})\.([1-9][0-9]?)\.([1-9])\.([A-Za-z0-9_-]{21}[AQgw])\.([A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])$/;

const N = 32768;
const R = 8;
const P = 1;
const TUZ_BOYUTU = 16;
const OZET_BOYUTU = 32;
const BELLEK_SINIRI = 64 * 1024 * 1024;

export function pinBicimiGecerli(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_DESENI.test(pin);
}

export function pinOzetiUret(pin: string, rastgele: (n: number) => Buffer = randomBytes): string {
  if (!pinBicimiGecerli(pin)) throw new RangeError('PIN biçimi geçersiz');
  const tuz = rastgele(TUZ_BOYUTU);
  if (tuz.length !== TUZ_BOYUTU) throw new RangeError('PIN tuzu uzunluğu geçersiz');
  const ozet = scryptSync(pin, tuz, OZET_BOYUTU, { N, r: R, p: P, maxmem: BELLEK_SINIRI });
  return `s1.${N}.${R}.${P}.${tuz.toString('base64url')}.${ozet.toString('base64url')}`;
}

export function pinDogrula(pin: string, ozet: string): boolean {
  if (!pinBicimiGecerli(pin) || typeof ozet !== 'string') return false;
  const eslesme = PIN_OZETI_DESENI.exec(ozet);
  if (eslesme === null) return false;
  const [, nMetni, rMetni, pMetni, tuz, beklenen] = eslesme;
  if (tuz === undefined || beklenen === undefined) return false;
  const n = Number(nMetni);
  const r = Number(rMetni);
  const p = Number(pMetni);
  if (n < 2 || n > 1048576 || (n & (n - 1)) !== 0 || r > 16 || p > 4) return false;
  try {
    const hesaplanan = scryptSync(pin, Buffer.from(tuz, 'base64url'), OZET_BOYUTU, { N: n, r, p, maxmem: BELLEK_SINIRI });
    return timingSafeEqual(hesaplanan, Buffer.from(beklenen, 'base64url'));
  } catch {
    return false;
  }
}

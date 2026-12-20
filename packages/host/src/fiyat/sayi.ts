// Fiyat hesabının tamsayı yardımcıları: kuruş ve baz puan, kayan nokta yok. Bölmeler yarım yukarı yuvarlanır.

/** a ÷ b, yarım yukarı (pozitif b; negatif payda simetrik). */
export function bolYuvarla(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b <= 0) throw new RangeError('Geçersiz bölme');
  const isaret = a < 0 ? -1 : 1;
  const m = Math.abs(a);
  const kalan = m % b;
  const bolum = (m - kalan) / b;
  return isaret * (kalan * 2 >= b ? bolum + 1 : bolum);
}

/** a × b ÷ c, yarım yukarı; ara çarpım bigint (taşma yok). Girdi geçersiz ya da sonuç güvenli tamsayı değilse null. */
export function carpBol(a: number, b: number, c: number): number | null {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(c) || c <= 0) return null;
  const p = BigInt(a) * BigInt(b);
  const m = p < 0n ? -p : p;
  const bolen = BigInt(c);
  const q = m / bolen + ((m % bolen) * 2n >= bolen ? 1n : 0n);
  const r = p < 0n ? -q : q;
  return r <= BigInt(Number.MAX_SAFE_INTEGER) && r >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(r) : null;
}

/** Kuruşu basamağa yuvarlar: `yukari` tavan, `en_yakin` yarım yukarı. */
export function yuvarla(kurus: number, basamak: number, yon: 'yukari' | 'en_yakin'): number {
  if (!Number.isSafeInteger(kurus) || !Number.isSafeInteger(basamak) || basamak <= 0) throw new RangeError('Geçersiz yuvarlama');
  if (yon === 'en_yakin') return bolYuvarla(kurus, basamak) * basamak;
  const kalan = ((kurus % basamak) + basamak) % basamak;
  return kalan === 0 ? kurus : kurus - kalan + basamak;
}

/** Tamsayı medyanı; çift sayıda iki ortancanın yarım yukarı ortalaması. Boş dizide null. */
export function medyan(degerler: readonly number[]): number | null {
  if (degerler.length === 0) return null;
  const s = [...degerler].sort((a, b) => a - b);
  const orta = Math.floor(s.length / 2);
  if (s.length % 2 === 1) return s[orta] ?? null;
  const a = s[orta - 1];
  const b = s[orta];
  return a === undefined || b === undefined ? null : bolYuvarla(a + b, 2);
}

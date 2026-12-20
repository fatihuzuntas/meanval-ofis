// Kanonik JSON: anahtarlar UTF-16 kod birimi sırasında, boşluksuz, undefined alan yok,
// sayılar yalnız güvenli tamsayı. İmza ve AAD girdisi bu dizgedir.

export function kanonik(deger: unknown): string {
  return yaz(deger, new Set());
}

function yaz(deger: unknown, yol: Set<object>): string {
  if (deger === null) return 'null';
  if (typeof deger === 'boolean') return deger ? 'true' : 'false';
  if (typeof deger === 'string') return JSON.stringify(deger);
  if (typeof deger === 'number') {
    if (!Number.isSafeInteger(deger)) throw new TypeError('kanonik: sayı güvenli tamsayı olmalı');
    return Object.is(deger, -0) ? '0' : String(deger);
  }
  if (typeof deger !== 'object') throw new TypeError(`kanonik: desteklenmeyen tür ${typeof deger}`);
  if (yol.has(deger)) throw new TypeError('kanonik: döngüsel yapı');
  yol.add(deger);
  let sonuc: string;
  if (Array.isArray(deger)) {
    sonuc = `[${deger.map((oge: unknown) => (oge === undefined ? 'null' : yaz(oge, yol))).join(',')}]`;
  } else {
    const proto: unknown = Object.getPrototypeOf(deger);
    if (proto !== Object.prototype && proto !== null) throw new TypeError('kanonik: yalnız düz nesne');
    const kayit = deger as Record<string, unknown>;
    const parcalar: string[] = [];
    // Varsayılan sort UTF-16 kod birimi sırasıdır.
    for (const anahtar of Object.keys(kayit).sort()) {
      const alan = kayit[anahtar];
      if (alan === undefined) continue;
      parcalar.push(`${JSON.stringify(anahtar)}:${yaz(alan, yol)}`);
    }
    sonuc = `{${parcalar.join(',')}}`;
  }
  yol.delete(deger);
  return sonuc;
}

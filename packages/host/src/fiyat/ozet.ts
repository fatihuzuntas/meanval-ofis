// Kararlı özetler: anahtarları sıralı JSON üstünde sha256. Girdi özetinde kalem sırası önemsizdir
// (aynı iş aynı özet), katalog özeti onay kapısının `hash`'idir.
import { createHash } from 'node:crypto';
import type { FiyatGirdisi, Katalog } from '@ofis/contracts';

/** Nesne anahtarları sıralı, `undefined` alanlar atlanmış JSON. */
export function kararliJson(deger: unknown): string {
  if (Array.isArray(deger)) return `[${deger.map((d) => kararliJson(d)).join(',')}]`;
  if (typeof deger === 'object' && deger !== null) {
    const alanlar = Object.entries(deger).filter(([, d]) => d !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${alanlar.map(([a, d]) => `${JSON.stringify(a)}:${kararliJson(d)}`).join(',')}}`;
  }
  return JSON.stringify(deger) ?? 'null';
}

const kalemAnahtari = (k: FiyatGirdisi['kalemler'][number]): string =>
  [k.kalem, k.karmasiklik, String(k.adet).padStart(2, '0'), k.eforBandi ?? ''].join('|');

/** Kalemler sıralanır; aynı iş farklı sırada girilse de özet aynıdır. */
export function girdiSirala(girdi: FiyatGirdisi): FiyatGirdisi {
  const kalemler = [...girdi.kalemler].sort((a, b) => {
    const x = kalemAnahtari(a);
    const y = kalemAnahtari(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return { kalemler, acil: girdi.acil };
}

export function girdiOzeti(girdi: FiyatGirdisi): string {
  return createHash('sha256').update(kararliJson(girdiSirala(girdi))).digest('hex');
}

export function katalogOzeti(katalog: Katalog): string {
  return createHash('sha256').update(kararliJson(katalog)).digest('base64url');
}

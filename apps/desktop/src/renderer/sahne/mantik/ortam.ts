// Boşta ortam jestleri: masada oturan boştaki karakter ara sıra etrafa bakar, kupadan yudum alır ya da
// omuz çevirir. Yalnız oturarak; yürüyüş, ekran ve balon gibi anlam taşıyan hiçbir şeye dokunmaz. Saf, Three'siz.
import type { PozParam } from './poz.js';
import { kimlikHash } from './renk.js';

export type OrtamJesti = 'bakis' | 'yudum' | 'omuz';

const JESTLER: readonly OrtamJesti[] = ['bakis', 'yudum', 'omuz'];
/** Karakter başına jest aralığı (sn): 40–90. */
export const JEST_ARALIK_EN_AZ = 40;
export const JEST_ARALIK_EN_COK = 90;
/** Jest penceresi (sn): 3–4. */
export const JEST_SURE_EN_AZ = 3;
export const JEST_SURE_EN_COK = 4;

export interface JestAni {
  readonly jest: OrtamJesti;
  /** Pencere içindeki ilerleme, [0, 1). */
  readonly ilerleme: number;
}

/** `saniye` anında süren jest; pencere dışında null. Aralık, süre ve kaydırma kimlik hash'inden. */
export function ortamJesti(id: string, saniye: number): JestAni | null {
  const h = kimlikHash(id);
  const aralik = JEST_ARALIK_EN_AZ + (h % (JEST_ARALIK_EN_COK - JEST_ARALIK_EN_AZ + 1));
  const sure = JEST_SURE_EN_AZ + (((h >>> 8) % 1000) / 1000) * (JEST_SURE_EN_COK - JEST_SURE_EN_AZ);
  const t = saniye + (((h >>> 18) % 1000) / 1000) * aralik;
  const tur = Math.floor(t / aralik);
  const yerel = t - tur * aralik;
  if (yerel >= sure) return null;
  const jest = JESTLER[kimlikHash(`${id}:${tur}`) % JESTLER.length] ?? 'bakis';
  return { jest, ilerleme: yerel / sure };
}

/** `oturur-nefes` üstüne geçersiz kılmalar; jest penceresi dışında null (poz bugünküyle aynı kalır). */
export function ortamPozu(id: string, saniye: number): Partial<PozParam> | null {
  const a = ortamJesti(id, saniye);
  if (a === null) return null;
  const u = a.ilerleme;
  // Uçlarda sıfır olan zarf: jest temel pozdan yumuşakça çıkar ve döner.
  const zarf = Math.sin(Math.PI * u);
  switch (a.jest) {
    case 'bakis':
      return { basDonus: 0.55 * Math.sin(2 * Math.PI * u) * zarf, basEgim: -0.05 * zarf };
    case 'yudum':
      return { kolSag: 0.9 + 1.5 * zarf ** 2, basEgim: -0.12 * zarf ** 2, govdeEgim: 0.08 - 0.06 * zarf };
    case 'omuz':
      return {
        govdeEgim: 0.08 - 0.14 * zarf, kolSol: 0.9 - 0.35 * zarf, kolSag: 0.9 - 0.35 * zarf,
        basEgim: 0.12 * Math.sin(2 * Math.PI * u) * zarf,
      };
  }
}

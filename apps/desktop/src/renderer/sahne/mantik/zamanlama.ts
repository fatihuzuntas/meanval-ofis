// Kare zamanlaması (plan §12.9): `frameloop="demand"`; aktifken sürekli, boşta ≤ 6 fps nefes,
// odak dışı ve gizli/küçültülmüş pencerede 0. DPR ≤ 2, büyük pencerede 1,5. Three'siz.
import { BUYUK_PENCERE_PIKSEL, DPR_BUYUK_PENCERE, DPR_UST } from './sabitler.js';

export type KareKipi = 'surekli' | 'nefes' | 'dur';

export interface KareDurumu {
  readonly odakta: boolean;
  readonly gorunur: boolean;
  /** Yürüyüş, demo, hareketli poz/ekran ya da kamera geçişi var. */
  readonly aktif: boolean;
  readonly nefesFps: number;
}

export function kareKipi(d: KareDurumu): KareKipi {
  if (!d.gorunur || !d.odakta) return 'dur';
  if (d.aktif) return 'surekli';
  return d.nefesFps > 0 ? 'nefes' : 'dur';
}

export function nefesAraligiMs(fps: number): number | null {
  return fps > 0 ? Math.round(1000 / fps) : null;
}

export function dprSec(cssGenislik: number, cssYukseklik: number, cihazDpr: number): number {
  const ust = Math.min(Math.max(1, cihazDpr), DPR_UST);
  return cssGenislik * cssYukseklik > BUYUK_PENCERE_PIKSEL ? Math.min(ust, DPR_BUYUK_PENCERE) : ust;
}

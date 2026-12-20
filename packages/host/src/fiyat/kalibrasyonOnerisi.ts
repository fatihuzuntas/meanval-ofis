// Aylık kalibrasyon önerisi (saf): hücre başına en az 3 emsal örneği; medyan mevcut birimden en az 500 bp
// saparsa (ya da hücre boşsa) hücre öneriye girer. Öneri katalogu değiştirmez; yalnız onaylı kart yeni sürümü açar.
import type { Katalog, KatalogGuncellemeHucresi } from '@ofis/contracts';
import { hucreBandi } from './bant.js';
import type { EmsalOrnegi } from './emsal.js';
import { medyan } from './sayi.js';

export const KALIBRASYON_ASGARI_ORNEK = 3;
export const KALIBRASYON_SAPMA_BP = 500;

export interface KalibrasyonOnerisi {
  hucreler: KatalogGuncellemeHucresi[];
  /** Önerilen yeni sürüm (mevcut + 1); değişen hücreler `emsal` kaynaklı. */
  katalog: Katalog;
}

export function kalibrasyonOnerisi(katalog: Katalog, ornekler: readonly EmsalOrnegi[]): KalibrasyonOnerisi | null {
  const hucreler: KatalogGuncellemeHucresi[] = [];
  const yeni = katalog.hucreler.map((h) => {
    const birimler = ornekler.filter((o) => o.kalem === h.kalem && o.karmasiklik === h.karmasiklik).map((o) => o.birimKurus);
    const m = birimler.length >= KALIBRASYON_ASGARI_ORNEK ? medyan(birimler) : null;
    if (m === null || m <= 0) return h;
    const mevcut = h.birimKurus;
    if (mevcut !== null && Math.abs(m - mevcut) * 10_000 < KALIBRASYON_SAPMA_BP * mevcut) return h;
    hucreler.push({ kalem: h.kalem, karmasiklik: h.karmasiklik, mevcutKurus: mevcut, oneriKurus: m, ornekAdedi: birimler.length });
    return { ...h, birimKurus: m, kaynak: 'emsal' as const, eforBandi: hucreBandi(m, katalog.saatlikKurus) };
  });
  if (hucreler.length === 0) return null;
  return { hucreler, katalog: { ...katalog, surum: katalog.surum + 1, hucreler: yeni } };
}

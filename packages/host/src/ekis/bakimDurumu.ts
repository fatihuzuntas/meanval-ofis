// Müşterinin bakım rozeti (saf okuma): `true` tamam, `false` bakımda değil, `null` bilinmiyor (bakım yansıması
// güncel değil). Bilinmeyen durumda bakıma dahil iş ücretli teklife dönüşmesin diye çağıran kartı erteler.
import { yillikUcretBekcisi } from '../bakim/bekci.js';
import type { BakimServisi } from '../bakim/servis.js';

export type BakimKaynagi = () => Pick<BakimServisi, 'hazirMi' | 'girdi'> | null;

export function bakimTamamMi(kaynak: BakimKaynagi, musteriId: string, simdi: number): boolean | null {
  const bakim = kaynak();
  if (bakim === null || !bakim.hazirMi()) return null;
  const g = bakim.girdi(musteriId, simdi);
  if (g === null) return false;
  const b = yillikUcretBekcisi(g);
  return b.kapsam === 'icinde' && b.durum === 'tamam';
}

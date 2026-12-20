// Canlı akış sekme rozeti (bulgu P2-11): olaylardan çıkan onay ve eylem kartlarına telefondan gelen açık çalıştırma
// istekleri eklenir. Uzaktan istek listesi Canlı akış paneli (gizliyken de kurulu) tarafından çekilir ve buraya yalnız
// sayı olarak bildirilir; rozet içerik taşımaz, kayıt modunda da sayı gösterilebilir.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useOlaySurumu } from '../../durum/baglam.js';
import type { OlayDeposu } from '../../durum/olayDeposu.js';
import { acikEylemler, bekleyenOnaylar } from './canliDurum.js';

let uzaktanSayi = 0;
const dinleyiciler = new Set<() => void>();

function abone(cb: () => void): () => void {
  dinleyiciler.add(cb);
  return () => dinleyiciler.delete(cb);
}

/** Açık uzaktan istek sayısını bildirir; değişmezse dinleyici uyanmaz. */
export function uzaktanIstekSayisiBildir(n: number): void {
  if (n === uzaktanSayi) return;
  uzaktanSayi = n;
  for (const cb of dinleyiciler) cb();
}

/** Bildiren bileşen kuruluyken sayıyı yayar; sökülünce (kopuş, revizyon) sıfırlar. */
export function useUzaktanIstekSayisiBildir(n: number): void {
  useEffect(() => uzaktanIstekSayisiBildir(n), [n]);
  useEffect(() => () => uzaktanIstekSayisiBildir(0), []);
}

/** Sekme rozeti için bekleyen kart sayısı (olaylardan). */
export function bekleyenKartSayisi(olaylar: Parameters<typeof bekleyenOnaylar>[0], uz: Parameters<typeof bekleyenOnaylar>[1] = null): number {
  return bekleyenOnaylar(olaylar, uz).length + acikEylemler(olaylar, uz).length;
}

/** Canlı akış rozeti: olay kartları + açık uzaktan istekler. */
export function useBekleyenKartRozeti(olaylar: OlayDeposu): number {
  const surum = useOlaySurumu(olaylar);
  const olaydan = useMemo(() => bekleyenKartSayisi(olaylar.olaylar, olaylar.uzlastirma), [olaylar, surum]);
  const uzaktan = useSyncExternalStore(abone, () => uzaktanSayi);
  return olaydan + uzaktan;
}

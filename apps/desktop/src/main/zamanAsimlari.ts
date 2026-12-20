// Metot başına istek zaman aşımı (tur 4 bulgu 3): uzun süren RPC'ler varsayılan 30 sn'ye takılıp
// yanlış "Host yanıt vermedi" üretmesin. Haritada olmayan metot varsayılanı kullanır.
import type { Metod } from '@ofis/contracts';

export const VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS = 30_000;

/**
 * `yetenek.yokla`: MCP aşaması (sunucu başına 15 sn, 3 eşzamanlı) + ardışık CLI komutları. `yetenek.liste
 * {tazele}` aynı yoklamayı host'ta en çok 20 sn bekler; ara sürüm host'lar için aynı üst sınır.
 */
export const METOT_ZAMAN_ASIMLARI: Readonly<Partial<Record<Metod, number>>> = {
  'yetenek.yokla': 90_000,
  'yetenek.liste': 90_000,
};

/** Öncelik: çağrıdaki açık süre → metot haritası → varsayılan. */
export function istekZamanAsimiMs(
  method: Metod,
  varsayilanMs: number,
  acikMs?: number,
  harita: Readonly<Partial<Record<Metod, number>>> = METOT_ZAMAN_ASIMLARI,
): number {
  return acikMs ?? harita[method] ?? varsayilanMs;
}

// İş taraması vade hesabı (saf): ilk kullanım, periyodik aralık, "Sonra" (+4 saat) ve "Bu turu atla" (+aralikGun).

export const GUN_MS = 24 * 60 * 60 * 1000;
export const SONRA_ERTELEME_MS = 4 * 60 * 60 * 1000;

export interface VadeGirdisi {
  /** Son tamamlanan/başlatılan tarama zamanı (epoch ms); hiç yoksa null. */
  sonTarama: number | null;
  /** "Sonra" tıklama zamanı (epoch ms); hiç yoksa null. */
  ertelendi: number | null;
  /** "Bu turu atla" tıklama zamanı (epoch ms); hiç yoksa null. */
  atlanan: number | null;
  /** Tarama aralığı (gün). */
  aralikGun: number;
  /** Şu an (epoch ms). */
  simdi: number;
}

export interface VadeSonucu {
  vadesiGeldi: boolean;
  /** Bir sonraki vade zamanı (epoch ms); ilk kullanımda henüz geçmiş olmadığından null. */
  sonraki: number | null;
}

/**
 * Taramanın vadesinin gelip gelmediğini ve bir sonraki vade zamanını hesaplar.
 * İlk kullanımda (tüm zamanlar null) vade gelmiştir; sonraki null döner.
 * "Sonra" tıklaması +4 saat, "atla" ve son tarama +aralikGun ileriye atar; en ileri hedef geçerlidir.
 */
export function vadeDurumu(g: VadeGirdisi): VadeSonucu {
  const aralikMs = Math.max(1, Math.floor(g.aralikGun)) * GUN_MS;
  const adaylar: number[] = [];
  if (g.sonTarama !== null) adaylar.push(g.sonTarama + aralikMs);
  if (g.ertelendi !== null) adaylar.push(g.ertelendi + SONRA_ERTELEME_MS);
  if (g.atlanan !== null) adaylar.push(g.atlanan + aralikMs);

  if (adaylar.length === 0) return { vadesiGeldi: true, sonraki: null };
  const sonraki = Math.max(...adaylar);
  return { vadesiGeldi: g.simdi >= sonraki, sonraki };
}

// Patron (22 Kas 2026): ofisin sahibi kendi Patron Odası'nda, isim tabelasının altındaki ana masada oturur. Three'siz.
// Sağlayıcı/çalışan değildir: koşu, olay, durum ya da IPC yok; yalnız renderer'da statik görünüm ve etiket.
// Ad yalnız dom/doku.ts'te bir sabittir; kayıt modunda etiket bu genel sözcüktür.
import { patronKoltugu } from '@ofis/yerlesim';
import type { KoltukKonumu, Yerlesim } from '@ofis/yerlesim';
import type { PatronEki } from './etiket.js';

/** Kayıt modunda (ve ad kaynağı yokken) patron hapının metni. */
export const PATRON_GENEL_ETIKET = 'Patron';
/**
 * Etiket çapası: baş üstü değil, oturan patronun sağ omzunun yanında ve biraz önünde (koltuktan 0,6 m, yükseklik
 * 1,1 m). Baş üstü çapa arkadaki duvar tabelasının yazısına izdüşüyordu; Patron Odası'nda koltuk duvara daha yakın
 * olduğundan çapa bir tık öne (masaya) alınır, duvardaki izdüşümü tabelanın altında kalır.
 */
export const PATRON_ETIKET_Y = 1.1;
export const PATRON_ETIKET_YAN = 0.6;
/** Çapanın yan ve ön bileşeni (hipotenüs PATRON_ETIKET_YAN). */
const ETIKET_ILERI = 0.45;
const ETIKET_SAG = Math.sqrt(PATRON_ETIKET_YAN ** 2 - ETIKET_ILERI ** 2);

export interface PatronYeri extends KoltukKonumu {
  readonly odaId: string;
}

/** Patron odasındaki (o.patron) koltuk; patron odası yoksa null. GM odası patron koltuğu taşımaz. */
export function patronYeri(y: Yerlesim): PatronYeri | null {
  for (const o of y.odalar) {
    const k = patronKoltugu(o);
    if (k) return { ...k, odaId: o.id };
  }
  return null;
}

/**
 * Patron hapı. İkinci koruma: kayıt modunda ad kaynağı hiç çağrılmaz, genel sözcük yazılır (kaynak da kayıt
 * modunda adı vermez). Kaynak yoksa da genel sözcük.
 */
export function patronEkiUret(y: Yerlesim, kayitModu: boolean, adKaynagi?: (kayitModu: boolean) => string): PatronEki | null {
  const p = patronYeri(y);
  if (!p) return null;
  const metin = kayitModu ? PATRON_GENEL_ETIKET : (adKaynagi?.(false) ?? PATRON_GENEL_ETIKET);
  // Sağ yan: bakış (sin yon, cos yon) ile yukarının vektörel çarpımı; ileri: bakış yönü.
  const x = p.x - Math.cos(p.yon) * ETIKET_SAG + Math.sin(p.yon) * ETIKET_ILERI;
  const z = p.z + Math.sin(p.yon) * ETIKET_SAG + Math.cos(p.yon) * ETIKET_ILERI;
  return { metin, odaId: p.odaId, x, y: PATRON_ETIKET_Y, z };
}

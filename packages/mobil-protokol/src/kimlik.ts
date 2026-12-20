// Kimlik biçimleri: 16 rastgele bayt → 22 karakter base64url; ofis kimliği.
import { z } from 'zod';
import { b64e, rastgeleBaytlar } from './b64.js';

export const KIMLIK22_DESENI = /^[A-Za-z0-9_-]{22}$/;
export const OFIS_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAC_KIMLIGI = 'mac' as const;

export const Kimlik22Semasi = z.string().regex(KIMLIK22_DESENI);
export const OfisIdSemasi = z.string().regex(OFIS_ID_DESENI);
/** Zarf uç kimliği: Mac sabit 'mac', telefon cihazId. */
export const UcKimligiSemasi = z.union([z.literal(MAC_KIMLIGI), Kimlik22Semasi]);

export type Kimlik22 = z.infer<typeof Kimlik22Semasi>;
export type OfisId = z.infer<typeof OfisIdSemasi>;

export function kimlikUret(): string {
  return b64e(rastgeleBaytlar(16));
}

/** Log için kısa kimlik (ilk 8 karakter). */
export function kisaKimlik(kimlik: string): string {
  return kimlik.slice(0, 8);
}

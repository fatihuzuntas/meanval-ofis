import { z } from 'zod';

export const TARAYICI_SUNUCUSU = 'claude-in-chrome';
export const TARAYICI_ARAC_ONEKI = 'mcp__claude-in-chrome__';

export const TarayiciKipiSemasi = z.enum(['serbest', 'onayli', 'kapali']);
export type TarayiciKipi = z.infer<typeof TarayiciKipiSemasi>;

export const ChromeCihaziSemasi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/);

export interface TarayiciAyari {
  kip: 'serbest' | 'onayli';
  cihaz: string;
}

export function tarayiciAraciMi(ad: string): boolean {
  return ad.startsWith(TARAYICI_ARAC_ONEKI);
}

export function tarayiciKisaAd(ad: string): string {
  return tarayiciAraciMi(ad) ? ad.slice(TARAYICI_ARAC_ONEKI.length) : ad;
}

export function adresSadelestir(ham: string): string | null {
  try {
    const adres = new URL(ham);
    if (adres.protocol !== 'http:' && adres.protocol !== 'https:') return null;
    return (adres.origin + adres.pathname).slice(0, 300);
  } catch {
    return null;
  }
}

const OZET_AYIRACI = ' · ';

export function tarayiciOzetiKur(eylem: string, adres?: string | null): string {
  return adres ? eylem + OZET_AYIRACI + adres : eylem;
}

export function tarayiciOzetiAyir(ozet: string): { eylem: string; adres: string | null } {
  const ayrac = ozet.lastIndexOf(OZET_AYIRACI);
  if (ayrac !== -1) {
    const adres = ozet.slice(ayrac + OZET_AYIRACI.length);
    if (/^https?:\/\//i.test(adres)) return { eylem: ozet.slice(0, ayrac), adres };
  }
  return { eylem: ozet, adres: null };
}

export const TARAYICI_GORUNTU_BAYT = 700 * 1024;
export const TARAYICI_GORUNTU_MIMELERI = ['image/png', 'image/jpeg', 'image/webp'] as const;

export const GorevTarayiciGoruntuParamsSemasi = z.strictObject({
  gorevId: z.string().min(1).max(128),
});
export type GorevTarayiciGoruntuParams = z.infer<typeof GorevTarayiciGoruntuParamsSemasi>;

export const GorevTarayiciGoruntuSonucuSemasi = z.strictObject({
  goruntu: z.strictObject({
    runId: z.string().min(1),
    mime: z.enum(TARAYICI_GORUNTU_MIMELERI),
    b64: z.base64().max(4 * Math.ceil(TARAYICI_GORUNTU_BAYT / 3)),
    ts: z.number(),
  }).nullable(),
});
export type GorevTarayiciGoruntuSonucu = z.infer<typeof GorevTarayiciGoruntuSonucuSemasi>;

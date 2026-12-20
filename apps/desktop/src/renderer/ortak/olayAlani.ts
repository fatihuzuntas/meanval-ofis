// Ofis olayları gevşek şemalıdır (`looseObject`); alanlar burada güvenle daraltılır.
import type { KayitliOlay } from '@ofis/contracts';

export type OlayAlanlari = Readonly<Record<string, unknown>>;

export function alanlar(olay: KayitliOlay): OlayAlanlari {
  return olay as unknown as OlayAlanlari;
}

export function metinAlani(olay: KayitliOlay, ad: string): string | undefined {
  const d = alanlar(olay)[ad];
  return typeof d === 'string' && d.length > 0 ? d : undefined;
}

export function sayiAlani(olay: KayitliOlay, ad: string): number | undefined {
  const d = alanlar(olay)[ad];
  return typeof d === 'number' && Number.isFinite(d) ? d : undefined;
}

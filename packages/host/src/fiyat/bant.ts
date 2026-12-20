// Katalog hücresi ve efor bandı yardımcıları (saf).
import {
  EFOR_BANTLARI, EforBandiSemasi, KalemKoduSemasi, KarmasiklikSemasi, type EforBandi, type Karmasiklik, type Katalog,
  type KatalogHucresi,
} from '@ofis/contracts';
import { bolYuvarla } from './sayi.js';

export type HucreKalemi = KatalogHucresi['kalem'];
/** Katalogda hücresi olan kalemler (`diger` hep efor bandıyla fiyatlanır). */
export const HUCRE_KALEMLERI: readonly HucreKalemi[] = KalemKoduSemasi.exclude(['diger']).options;
export const KARMASIKLIK_SIRASI: readonly Karmasiklik[] = KarmasiklikSemasi.options;

/** Dakikayı içeren bant; alt uçtan küçükse ilk, üst uçtan büyükse son bant (kırpılır). */
export function bantBul(dakika: number): EforBandi {
  const bantlar = EforBandiSemasi.options;
  for (const b of bantlar) if (dakika < EFOR_BANTLARI[b].ustDk) return b;
  return bantlar[bantlar.length - 1] ?? 'b7';
}

/**
 * Dolu hücrenin bandı: süre = birim × 60 ÷ saatlik dakika. Yarı açık sınır yuvarlanmış süreyle değil, doğrudan
 * `birim × 60 < üstDk × saatlik` karşılaştırmasıyla seçilir (59,6 dk ilk banttadır); çarpımlar bigint.
 */
export function hucreBandi(birimKurus: number, saatlikKurus: number): EforBandi {
  const bantlar = EforBandiSemasi.options;
  const pay = BigInt(birimKurus) * 60n;
  for (const b of bantlar) if (pay < BigInt(EFOR_BANTLARI[b].ustDk) * BigInt(saatlikKurus)) return b;
  return bantlar[bantlar.length - 1] ?? 'b7';
}

/** Bant sınırının bedeli: adet × dakika × saatlik ÷ 60. */
export function eforKurusu(adet: number, dakika: number, saatlikKurus: number): number {
  return bolYuvarla(adet * dakika * saatlikKurus, 60);
}

export function hucreBul(katalog: Katalog, kalem: string, karmasiklik: Karmasiklik): KatalogHucresi | null {
  return katalog.hucreler.find((h) => h.kalem === kalem && h.karmasiklik === karmasiklik) ?? null;
}

export const hucreAnahtari = (kalem: string, karmasiklik: Karmasiklik): string => `${kalem}|${karmasiklik}`;

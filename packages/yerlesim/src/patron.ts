// Patron odası (22 Kas 2026): Kullanıcının GM odasından ayrı, iki kat geniş odası; satır 0'ın kuzeybatı köşesinde.
// Patron çalışan değil: oturanı ve koltuk düğümü yok (renderer statik çizer); kapı/teslim düğümleri olur.
import type { CozulmusOda } from './cozum.js';
import { PATRON_ODA_ID, TOPLANTI_ODA_ID } from './kimlikler.js';
import { KOLTUK_ARALIK, PATRON_ODA_GENISLIK, dikdortgen, yuvarla } from './sabitler.js';
import type { Dikdortgen, Oda, Taraf } from './tipler.js';

/** Koltuğun masa merkezine z uzaklığı. */
export const KOLTUK_MASA_ARALIGI = 0.9;
/** Patron masası: arka duvardan merkezine uzaklık ve ölçüler. */
const PATRON_MASA_DUVAR = 1.9;
const PATRON_MASA_GENISLIK = 2.8;
const PATRON_MASA_YARIM_DERINLIK = 0.55;

export interface KoltukKonumu {
  readonly x: number;
  readonly z: number;
  /** Bakış yönü (0 = +z). */
  readonly yon: number;
}

/** Yuva → koltuk: çift yuva masanın kuzeyinde (+z'ye bakar), tek yuva güneyinde (−z'ye bakar). */
export function yuvaKonumu(merkezX: number, merkezZ: number, sutun: number, yuva: number): KoltukKonumu {
  const sira = yuva % 2;
  return {
    x: merkezX - (sutun * KOLTUK_ARALIK) / 2 + KOLTUK_ARALIK / 2 + Math.floor(yuva / 2) * KOLTUK_ARALIK,
    z: merkezZ + (sira === 0 ? -1 : 1) * KOLTUK_MASA_ARALIGI,
    yon: sira === 0 ? 0 : Math.PI,
  };
}

/** Çözümdeki patron odası: kurumsuz, oturansız; genişliği süit ayak izi (en az PATRON_ODA_GENISLIK). */
export function patronOdasi(genislik = PATRON_ODA_GENISLIK): CozulmusOda {
  return {
    id: PATRON_ODA_ID, ad: 'Patron Odası', kurumId: null, renk: null, gm: false, sentetik: false,
    patron: true, prestijli: false, ortakProje: false, enAzGenislik: genislik, oturanlar: [],
  };
}

/** Kişisel odalar yokken süitin güney ayak izini dolduran nötr, oturansız, kurumsuz Toplantı Odası. */
export function toplantiOdasi(genislik: number): CozulmusOda {
  return {
    id: TOPLANTI_ODA_ID, ad: 'Toplantı Odası', kurumId: null, renk: null, gm: false, sentetik: true,
    patron: false, prestijli: false, ortakProje: false, enAzGenislik: genislik, oturanlar: [],
  };
}

/** Ana masa: dış (arka) duvarın ortasına yakın; kuzey odada kuzey duvar. */
export function patronMasasi(sinir: Dikdortgen, taraf: Taraf): Dikdortgen {
  const x = (sinir.x0 + sinir.x1) / 2;
  const z = taraf === 'kuzey' ? sinir.z0 + PATRON_MASA_DUVAR : sinir.z1 - PATRON_MASA_DUVAR;
  return dikdortgen(
    x - PATRON_MASA_GENISLIK / 2, z - PATRON_MASA_YARIM_DERINLIK, x + PATRON_MASA_GENISLIK / 2, z + PATRON_MASA_YARIM_DERINLIK,
  );
}

/** Patron koltuğu: masa ile arka duvar arasında, yüzü odaya (kuzey odada güneye). Patron odası değilse null. */
export function patronKoltugu(o: Oda): KoltukKonumu | null {
  if (!o.patron) return null;
  const m = o.masa;
  const kuzey = o.taraf === 'kuzey';
  const z = (m.z0 + m.z1) / 2 + (kuzey ? -1 : 1) * KOLTUK_MASA_ARALIGI;
  return { x: yuvarla((m.x0 + m.x1) / 2), z: yuvarla(z), yon: yuvarla(kuzey ? 0 : Math.PI) };
}

// Amblem plakaları (22 Kas 2026): prestijli kurum odasının arka duvarında, kurum amblemi için yer. Three'siz.
// Anahtar yalnız kanadın girdi amblemidir; kayıt modunda hiç anahtar dönmez (dokular üretilmez, plaka nötr kalır).
import type { Yerlesim } from '@ofis/yerlesim';

/** Dokulu amblem en çok bu kadar farklı anahtar için çizilir (her biri tek çizim çağrısı). */
export const AMBLEM_UST = 4;
/** Plaka merkez yüksekliği ve kenar ölçüleri (m). */
export const PLAKA_Y = 1.35;
export const PLAKA_OLCU = 1.3;
export const PLAKA_CERCEVE = 1.44;
/** Arka duvardan uzaklıklar: ahşap panel, pirinç çerçeve, nötr plaka, amblem yüzü. */
export const PLAKA_DERINLIK = { panel: 0.1, cerceve: 0.14, plaka: 0.16, yuz: 0.18 } as const;

export interface AmblemPlakasi {
  readonly odaId: string;
  /** Kanadın amblem anahtarı; yoksa nötr plaka. */
  readonly anahtar: string | null;
  /** Yüzün merkezi. */
  readonly x: number;
  readonly z: number;
  /** Plakanın baktığı yön (0 = +z): odanın içine. */
  readonly yon: number;
}

/** Her prestijli odanın arka duvarı (kuzey odada z0, güney odada z1) ortasında bir plaka. */
export function amblemPlakalari(y: Yerlesim): AmblemPlakasi[] {
  const l: AmblemPlakasi[] = [];
  for (const o of y.odalar) {
    if (!o.prestijli) continue;
    const kanat = y.kanatlar.find((k) => k.id === o.kanatId);
    const kuzey = o.taraf === 'kuzey';
    l.push({
      odaId: o.id, anahtar: kanat?.amblem ?? null, x: (o.sinir.x0 + o.sinir.x1) / 2,
      z: kuzey ? o.sinir.z0 + PLAKA_DERINLIK.yuz : o.sinir.z1 - PLAKA_DERINLIK.yuz, yon: kuzey ? 0 : Math.PI,
    });
  }
  return l;
}

/** Doku istenecek anahtarlar: tekil, sıra korunur, en çok AMBLEM_UST; kayıt modunda boş (çift koruma). */
export function amblemAnahtarlari(plakalar: readonly AmblemPlakasi[], kayitModu: boolean): string[] {
  if (kayitModu) return [];
  const l: string[] = [];
  for (const p of plakalar) if (p.anahtar !== null && !l.includes(p.anahtar)) l.push(p.anahtar);
  return l.slice(0, AMBLEM_UST);
}

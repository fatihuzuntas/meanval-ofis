// Etiket planı zamanlaması (plan §12.5): plan en çok PLAN_ARALIGI_MS'de bir kurulur; her karede yalnız konumlar
// izdüşer. Kamera durduğunda son plan güncel kameradan kurulmalı: `frameloop="demand"` ile odak dışı pencerede
// (macOS'ta odaksız pencere de tekerlekle yakınlaşır) nefes karesi yok, kısılan son karenin eski planı kalırdı ve
// sıkışık salon hapları üst üste binerdi. Three'siz ve saf.
export const PLAN_ARALIGI_MS = 120;

export interface PlanSaati {
  readonly gecersiz: boolean;
  readonly sonPlan: number;
  /** Son planın kurulduğu kameranın anahtarı (`kameraAnahtari`). */
  readonly planKamerasi: string | null;
}

/** `planla`: bu karede plan kurulur. `kareIste`: plan kısıldı ama kamera plandan beri değişti; bir kare daha iste. */
export function planKarari(z: PlanSaati, simdi: number, kamera: string): { planla: boolean; kareIste: boolean } {
  if (z.gecersiz || simdi - z.sonPlan > PLAN_ARALIGI_MS) return { planla: true, kareIste: false };
  return { planla: false, kareIste: kamera !== z.planKamerasi };
}

/** Kamera dünya ve izdüşüm matrisleri + tuval boyutu: etiket konumlarını belirleyen her şey. */
export function kameraAnahtari(dunya: ArrayLike<number>, izdusum: ArrayLike<number>, w: number, h: number): string {
  let s = `${w}x${h}`;
  for (let i = 0; i < dunya.length; i++) s += `,${(dunya[i] ?? 0).toFixed(4)}`;
  for (let i = 0; i < izdusum.length; i++) s += `,${(izdusum[i] ?? 0).toFixed(4)}`;
  return s;
}

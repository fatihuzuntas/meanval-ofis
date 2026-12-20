// Netleştirme sıra puanı (saf): bitişi ≤60 gün alan `1000 + (60 - kalanGun)` · bizim sunucuda
// canlı `800` · Showcase'te sahipliği/tanımlayıcısı eksik `600` · ortak repo `400` · yalnız
// GitHub/klasör `200`. Eşitlikte anahtar/küme ASCII alfabetik. Küme puanı üyelerin en yükseğidir.

export const PUAN_BITIS_TABAN = 1000;
export const PUAN_BITIS_PENCERE_GUN = 60;
export const PUAN_CANLI = 800;
export const PUAN_SHOWCASE_EKSIK = 600;
export const PUAN_ORTAK_REPO = 400;
export const PUAN_VARSAYILAN = 200;

export interface PuanGirdisi {
  /** Bitiş günü − bugün (İstanbul); geçmişse negatif, bilinmiyorsa null. */
  kalanGun: number | null;
  /** Bizim Coolify sunucumuzda canlı mı. */
  canli: boolean;
  /** Showcase'te olup sahipliği (biz/musteri/yansitma) ya da tanımlayıcısı eksik mi. */
  showcaseEksik: boolean;
  /** Ortak/collaborator/org reposu mu. */
  ortakRepo: boolean;
}

export function uyePuaniHesapla(g: PuanGirdisi): number {
  let puan = PUAN_VARSAYILAN;
  if (g.ortakRepo) puan = Math.max(puan, PUAN_ORTAK_REPO);
  if (g.showcaseEksik) puan = Math.max(puan, PUAN_SHOWCASE_EKSIK);
  if (g.canli) puan = Math.max(puan, PUAN_CANLI);
  if (g.kalanGun !== null && g.kalanGun <= PUAN_BITIS_PENCERE_GUN) {
    // Geçmiş bitişler (negatif kalanGun) 1060 üstüne çıkarak en üste oturur.
    const fark = Math.min(3650, PUAN_BITIS_PENCERE_GUN - g.kalanGun);
    puan = Math.max(puan, PUAN_BITIS_TABAN + fark);
  }
  return puan;
}

export function kumePuaniHesapla(uyePuanlari: readonly number[]): number {
  let en = PUAN_VARSAYILAN;
  for (const p of uyePuanlari) if (p > en) en = p;
  return en;
}

/** Puan azalan, eşitlikte anahtar/küme ASCII artan. */
export function siraKarsilastir(a: { siraPuani: number; anahtar: string }, b: { siraPuani: number; anahtar: string }): number {
  if (a.siraPuani !== b.siraPuani) return b.siraPuani - a.siraPuani;
  return a.anahtar < b.anahtar ? -1 : a.anahtar > b.anahtar ? 1 : 0;
}

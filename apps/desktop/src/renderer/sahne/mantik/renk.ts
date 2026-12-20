// Kimlik hash'inden varyasyon ve durum → renk eşlemeleri (plan §12.4, §12.7). Three'siz.
import type { Ekran, NoktaRengi } from '@ofis/sahne-model';

/** FNV-1a 32 bit: aynı kimlik her açılışta aynı görünümü alır. */
export function kimlikHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const TEN_TONLARI = ['#f1c9a5', '#d9a77e', '#b07a52', '#7a5136'] as const;
export const SAC_RENKLERI = ['#2a1d14', '#5a3b22', '#a57a43', '#1c1c1f', '#7d7d80'] as const;
/** Dört saç ve iki şapka varyantı; her karakter tam birini taşır. */
export const SAC_VARYANT_SAYISI = 4;
export const SAPKA_VARYANT_SAYISI = 2;

export interface KarakterVaryanti {
  readonly ten: string;
  /** 0-3 saç, 4-5 şapka. */
  readonly basUstu: number;
  readonly sacRengi: string;
  /** Animasyon fazı (karakterler senkron nefes almasın). */
  readonly faz: number;
}

export function karakterVaryanti(id: string): KarakterVaryanti {
  const h = kimlikHash(id);
  return {
    ten: TEN_TONLARI[h % TEN_TONLARI.length] ?? TEN_TONLARI[0],
    basUstu: (h >>> 3) % (SAC_VARYANT_SAYISI + SAPKA_VARYANT_SAYISI),
    sacRengi: SAC_RENKLERI[(h >>> 7) % SAC_RENKLERI.length] ?? SAC_RENKLERI[0],
    faz: ((h >>> 11) % 1000) / 1000 * Math.PI * 2,
  };
}

interface EkranTanimi {
  readonly renk: number;
  /** Yanıp sönme/nabız: kare başına yeniden yazılır. */
  readonly hareketli: 'yok' | 'nabiz' | 'yanip-son';
}

const EKRAN: Readonly<Record<Ekran, EkranTanimi>> = {
  kapali: { renk: 0x101216, hareketli: 'yok' },
  los: { renk: 0x2c3846, hareketli: 'yok' },
  acik: { renk: 0xdfe9f5, hareketli: 'yok' },
  'sakin-mavi': { renk: 0x5b9bd5, hareketli: 'yok' },
  'parlak-turkuaz': { renk: 0x2de2d0, hareketli: 'yok' },
  'terminal-yesili': { renk: 0x2fd15a, hareketli: 'yok' },
  'mor-nabiz': { renk: 0x9b5de5, hareketli: 'nabiz' },
  'sari-cerceve': { renk: 0xf2c230, hareketli: 'yanip-son' },
  karanlik: { renk: 0x07080a, hareketli: 'yok' },
  'yesil-parilti': { renk: 0x7dff9a, hareketli: 'nabiz' },
  'kirmizi-cerceve': { renk: 0xe5484d, hareketli: 'yok' },
  'isik-izi': { renk: 0x7fe3ff, hareketli: 'nabiz' },
};

export function ekranHareketliMi(e: Ekran): boolean {
  return EKRAN[e].hareketli !== 'yok';
}

/** Ekran rengi (0xRRGGBB); hareketli ekranlarda `saniye` ile parlaklık değişir. */
export function ekranRengi(e: Ekran, saniye: number): number {
  const t = EKRAN[e];
  if (t.hareketli === 'yok') return t.renk;
  const k = t.hareketli === 'yanip-son'
    ? (Math.floor(saniye * 2) % 2 === 0 ? 1 : 0.35)
    : 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(saniye * Math.PI * 2));
  return olcekle(t.renk, k);
}

function olcekle(renk: number, k: number): number {
  const r = Math.round(((renk >> 16) & 0xff) * k);
  const g = Math.round(((renk >> 8) & 0xff) * k);
  const b = Math.round((renk & 0xff) * k);
  return (r << 16) | (g << 8) | b;
}

/** Etiket hapındaki durum noktası (CSS rengi); `yok` noktayı gizler. */
export const NOKTA_CSS: Readonly<Record<NoktaRengi, string | null>> = {
  gri: '#8a8f98',
  sari: '#e3b341',
  mavi: '#4c8dff',
  yesil: '#3ddc84',
  turuncu: '#f08c3a',
  kirmizi: '#e5484d',
  'soluk-gri': '#5d6169',
  yok: null,
};

/** `#rrggbb` geçerliyse onu, değilse yedeği verir (YAML'dan gelen renk serbest metindir). */
export function guvenliRenk(renk: string | null | undefined, yedek: string): string {
  return typeof renk === 'string' && /^#[0-9a-fA-F]{6}$/.test(renk) ? renk : yedek;
}

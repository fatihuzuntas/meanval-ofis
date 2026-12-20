// Yerleşim ölçütleri (22 Kas 2026): ana alanda boş zemin ve ortak alan bloğunda boş halı oranı. Saf, üç boyutsuz.
import { KORIDOR_GENISLIK } from './sabitler.js';
import type { Dikdortgen, Yerlesim } from './tipler.js';

/** Ortak alan mobilyasının çevresinde kullanım (geçiş/oturma) payı sayılan şerit. */
export const KULLANIM_PAYI = 0.5;
const EPS = 1e-9;

const alan = (d: Dikdortgen): number => Math.max(0, d.x1 - d.x0) * Math.max(0, d.z1 - d.z0);

function kirp(d: Dikdortgen, s: Dikdortgen): Dikdortgen | null {
  const k = { x0: Math.max(d.x0, s.x0), z0: Math.max(d.z0, s.z0), x1: Math.min(d.x1, s.x1), z1: Math.min(d.z1, s.z1) };
  return k.x1 - k.x0 > EPS && k.z1 - k.z0 > EPS ? k : null;
}

/** Dikdörtgenlerin `sinir` içinde kalan birleşim alanı (koordinat sıkıştırma; çakışmalar bir kez sayılır). */
export function birlesimAlani(liste: readonly Dikdortgen[], sinir: Dikdortgen): number {
  const l = liste.flatMap((d) => kirp(d, sinir) ?? []);
  const xs = [...new Set(l.flatMap((d) => [d.x0, d.x1]))].sort((a, b) => a - b);
  let toplam = 0;
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1] ?? 0;
    const b = xs[i] ?? 0;
    const araliklar = l.filter((d) => d.x0 <= a + EPS && d.x1 >= b - EPS).map((d) => [d.z0, d.z1] as const)
      .sort((p, q) => p[0] - q[0]);
    let boy = 0;
    let acik: [number, number] | null = null;
    for (const [z0, z1] of araliklar) {
      if (acik === null || z0 > acik[1]) {
        if (acik) boy += acik[1] - acik[0];
        acik = [z0, z1];
      } else acik[1] = Math.max(acik[1], z1);
    }
    if (acik) boy += acik[1] - acik[0];
    toplam += boy * (b - a);
  }
  return toplam;
}

/** Ana alan: binanın ortak alan bloğunun batısında kalan tüm derinliği. */
export function anaAlan(y: Yerlesim): Dikdortgen {
  const { ana, yan } = y.sinirlar;
  return { x0: ana.x0, z0: ana.z0, x1: yan.x0, z1: ana.z1 };
}

/**
 * Boş zemin oranı = (ana alan − odalar ∪ satır koridorları ∪ batı omurgası) / ana alan. Koridor satır başına ana
 * alanın tüm genişliğinde; batı omurgası (birden çok satırda) ilk odanın batısındaki şerit, satırların derinliğinde.
 */
export function bosZeminOrani(y: Yerlesim): number {
  const a = anaAlan(y);
  const toplam = alan(a);
  if (toplam <= EPS) return 0;
  const yarim = KORIDOR_GENISLIK / 2;
  const koridorlar = [...new Set(y.kanatlar.map((k) => k.koridorZ))].sort((p, q) => p - q);
  const dolu: Dikdortgen[] = [
    ...y.odalar.map((o) => o.sinir),
    ...koridorlar.map((z) => ({ x0: a.x0, z0: z - yarim, x1: a.x1, z1: z + yarim })),
  ];
  const enBati = Math.min(...y.odalar.map((o) => o.sinir.x0));
  const enAlt = Math.max(...y.odalar.map((o) => o.sinir.z1));
  if (koridorlar.length > 1 && enBati > a.x0 + EPS) dolu.push({ x0: a.x0, z0: a.z0, x1: enBati, z1: enAlt });
  return Math.max(0, (toplam - birlesimAlani(dolu, a)) / toplam);
}

const genislet = (d: Dikdortgen, p: number): Dikdortgen => ({ x0: d.x0 - p, z0: d.z0 - p, x1: d.x1 + p, z1: d.z1 + p });
const merkezli = (x: number, z: number, gx: number, gz: number): Dikdortgen =>
  ({ x0: x - gx / 2, z0: z - gz / 2, x1: x + gx / 2, z1: z + gz / 2 });

/**
 * Ortak alan bloğunda boş halı oranı: bölgelerin (Yeni İş, Salon, Arşiv) alanından mobilya (pod, kanepe grubu,
 * dekor, raf, kartlık, kahve köşesi, okuma masası) ve çevresindeki KULLANIM_PAYI şeridi düşüldükten sonra kalan pay.
 */
export function doguBosHaliOrani(y: Yerlesim): number {
  const b = y.yanBina;
  const kahve = merkezli(b.kahveKosesi.x, b.kahveKosesi.z + 1.0, 3.6, 3.0);
  const okuma = y.yerler.filter((r) => r.tur === 'okuma').map((r) => merkezli(r.x + 0.6, r.z, 1.6, 1.2));
  const mobilya = [
    ...b.podlar.map((p) => p.sinir), ...b.hazirPodlar.map((p) => p.sinir), ...b.kanepeGruplari.map((g) => g.sinir),
    ...b.dekorlar.map((d) => d.sinir), ...b.rafUniteleri.map((r) => r.sinir), ...b.kartliklar.map((k) => k.sinir),
    kahve, ...okuma,
  ].map((d) => genislet(d, KULLANIM_PAYI));
  let toplam = 0;
  let dolu = 0;
  for (const bolge of b.bolgeler) {
    toplam += alan(bolge.sinir);
    dolu += birlesimAlani(mobilya, bolge.sinir);
  }
  return toplam <= EPS ? 0 : Math.max(0, (toplam - dolu) / toplam);
}

// navGraph üzerinde en kısa yol (plan §12.2): Dijkstra; ızgara, navmesh ve fizik yok.
import type { NavGraph, Nokta } from './tipler.js';

export interface Yol {
  readonly dugumler: readonly string[];
  readonly noktalar: readonly Nokta[];
  readonly uzunluk: number;
}

export type Komsuluk = ReadonlyMap<string, ReadonlyArray<{ readonly hedef: string; readonly uzunluk: number }>>;

export function komsulukKur(graf: NavGraph): Komsuluk {
  const k = new Map<string, Array<{ hedef: string; uzunluk: number }>>();
  for (const d of graf.dugumler) k.set(d.id, []);
  for (const e of graf.kenarlar) {
    k.get(e.a)?.push({ hedef: e.b, uzunluk: e.uzunluk });
    k.get(e.b)?.push({ hedef: e.a, uzunluk: e.uzunluk });
  }
  return k;
}

/** Yalnız kenarlar üzerinden en kısa yol; ulaşılamıyorsa null. */
export function yolBul(graf: NavGraph, baslangic: string, hedef: string, komsuluk: Komsuluk = komsulukKur(graf)): Yol | null {
  if (!komsuluk.has(baslangic) || !komsuluk.has(hedef)) return null;
  const mesafe = new Map<string, number>([[baslangic, 0]]);
  const onceki = new Map<string, string>();
  const ziyaret = new Set<string>();
  // Küçük graf (~birkaç yüz düğüm): basit ikili yığın yerine sıralı sınır listesi yeterli.
  const sinir: Array<[number, string]> = [[0, baslangic]];
  while (sinir.length > 0) {
    let enIyi = 0;
    for (let i = 1; i < sinir.length; i++) {
      const a = sinir[i];
      const b = sinir[enIyi];
      if (a && b && (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]))) enIyi = i;
    }
    const secilen = sinir.splice(enIyi, 1)[0];
    if (!secilen) break;
    const [m, d] = secilen;
    if (ziyaret.has(d)) continue;
    ziyaret.add(d);
    if (d === hedef) break;
    for (const { hedef: h, uzunluk } of komsuluk.get(d) ?? []) {
      if (ziyaret.has(h)) continue;
      const yeni = m + uzunluk;
      const eski = mesafe.get(h);
      if (eski === undefined || yeni < eski) {
        mesafe.set(h, yeni);
        onceki.set(h, d);
        sinir.push([yeni, h]);
      }
    }
  }
  const toplam = mesafe.get(hedef);
  if (toplam === undefined) return null;
  const dugumler: string[] = [hedef];
  let imlec = hedef;
  while (imlec !== baslangic) {
    const o = onceki.get(imlec);
    if (o === undefined) return null;
    dugumler.unshift(o);
    imlec = o;
  }
  const konum = new Map(graf.dugumler.map((d) => [d.id, { x: d.x, z: d.z }] as const));
  const noktalar = dugumler.map((id) => konum.get(id) ?? { x: 0, z: 0 });
  return { dugumler, noktalar, uzunluk: Math.round(toplam * 100) / 100 };
}

/** Yürüyüş süresi: plan §12.4 (yürüyüş 1,8 m/s; taşınmada 3 m/s). */
export function yurumeSuresiMs(yol: Yol, hizMs = 1.8): number {
  return Math.round((yol.uzunluk / hizMs) * 1000);
}

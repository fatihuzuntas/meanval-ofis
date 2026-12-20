// Şerit bölme DP'si (kare düzen, 22 Kas 2026): ana sıra (X) şeritlere bitişik dilimler hâlinde dağılır; proje
// odaları (J) sırasını koruyarak şerit sonlarına (ortak alan bloğuna bitişik doğu ucu) eklenir. Saf, deterministik.

/** Yaslanabilir oda birimi: doğal genişlik, en çok genişlik, öncelikli genişleme (patron/temsil). */
export interface Birim {
  readonly dogal: number;
  readonly ust: number;
  readonly oncelik: boolean;
}

/** Şerit j sonundaki X konumu kısıtı: `tam` birebir, `enAz` alt sınır. */
export interface KesitKisiti {
  readonly tam?: number | undefined;
  readonly enAz?: number | undefined;
}

export interface SeritGorevi {
  readonly uzunluk: number;
  /** Şerit sayısı (2 × satır). Şerit 0 ve 1 (satır 0) başında patron süiti vardır. */
  readonly seritSayisi: number;
  /** Süit genişliği aralığı: doğal ve en çok; seçilen p her iki şeritte aynıdır (ayak izi). */
  readonly suit: { readonly alt: number; readonly ust: number };
  readonly xs: readonly Birim[];
  readonly js: readonly Birim[];
  /** Katı: her şerit tam dolar (Σ doğal ≤ L ≤ Σ üst); değilse doldurulamayan artık boş sayılır. */
  readonly kati: boolean;
  /** Şerit 0'ın en az X birimi (GM patronun hemen doğusunda). */
  readonly ilkSeritEnAz: number;
  readonly kesitler: ReadonlyMap<number, KesitKisiti>;
}

export interface Dilim {
  readonly x0: number;
  readonly x1: number;
  readonly j0: number;
  readonly j1: number;
}

export interface SeritCozumu {
  readonly maliyet: number;
  /** Doldurulamayan toplam şerit uzunluğu (m). */
  readonly bos: number;
  /** Seçilen süit genişliği (patron önceliği: aralığın en büyüğü). */
  readonly suit: number;
  readonly dilimler: readonly Dilim[];
}

const EPS = 1e-6;
/** Gevşek modda boş metrenin dolgu dengesizliğine göre ağırlığı. */
const BOS_AGIRLIK = 10;
/** Proje odası son şeritten her uzaklaştıkça küçük ceza: mümkünse son satırın sonunda kalır. */
const PROJE_ERKEN = 0.02;

interface Onek {
  readonly dogal: number[];
  readonly ust: number[];
}

function onekler(l: readonly Birim[]): Onek {
  const dogal = [0];
  const ust = [0];
  for (const b of l) {
    dogal.push((dogal.at(-1) ?? 0) + b.dogal);
    ust.push((ust.at(-1) ?? 0) + b.ust);
  }
  return { dogal, ust };
}

const fark = (o: readonly number[], a: number, b: number): number => (o[b] ?? 0) - (o[a] ?? 0);

interface Secenek {
  readonly e: number;
  readonly u: number;
  readonly dogal: number;
  readonly ust: number;
}

/** Bir şeridin (s, t)'den başlayan olası dilimleri; `bas` sabit baş genişliği (süitte en küçük p). */
function secenekler(
  g: SeritGorevi, px: Onek, pj: Onek, j: number, s: number, t: number, bas: number,
): Secenek[] {
  const l: Secenek[] = [];
  const kesit = g.kesitler.get(j);
  for (let e = s; e <= g.xs.length; e++) {
    const xd = fark(px.dogal, s, e);
    if (bas + xd > g.uzunluk + EPS) break;
    if (j === 0 && e < g.ilkSeritEnAz) continue;
    if (kesit?.tam !== undefined && e !== kesit.tam) continue;
    if (kesit?.enAz !== undefined && e < kesit.enAz) continue;
    for (let u = t; u <= g.js.length; u++) {
      const dogal = xd + fark(pj.dogal, t, u);
      if (bas + dogal > g.uzunluk + EPS) break;
      l.push({ e, u, dogal, ust: fark(px.ust, s, e) + fark(pj.ust, t, u) });
    }
  }
  return l;
}

/** Şerit maliyeti: dolgu dengesi ((L − doğal) / L)² ve gevşekte boş metre. */
function seritMaliyeti(L: number, dogal: number, bos: number, kati: boolean): number {
  return ((L - Math.min(dogal, L)) / L) ** 2 + (kati ? 0 : BOS_AGIRLIK * bos);
}

/** En düşük maliyetli bölme; çözüm yoksa null. Satır 0'ın iki şeridi süit genişliği p üzerinden birlikte seçilir. */
export function seritleriBol(g: SeritGorevi): SeritCozumu | null {
  const L = g.uzunluk;
  const S = g.seritSayisi;
  const nx = g.xs.length;
  const nj = g.js.length;
  const px = onekler(g.xs);
  const pj = onekler(g.js);
  const boy = (S + 1) * (nx + 1) * (nj + 1);
  const ind = (j: number, s: number, t: number): number => (j * (nx + 1) + s) * (nj + 1) + t;
  const f = new Float64Array(boy).fill(Infinity);
  const bosT = new Float64Array(boy);
  const secX = new Int32Array(boy);
  const secJ = new Int32Array(boy);
  const suitT = new Float64Array(boy);
  // Satır 0: iki şerit ve ortak p birlikte (patron önceliği: uygun aralığın en büyük p'si).
  for (const a of secenekler(g, px, pj, 0, 0, 0, g.suit.alt)) {
    for (const b of secenekler(g, px, pj, 1, a.e, a.u, g.suit.alt)) {
      const ust = Math.min(g.suit.ust, L - a.dogal, L - b.dogal);
      const alt = Math.max(g.suit.alt, L - a.ust, L - b.ust);
      if (ust < g.suit.alt - EPS || (g.kati && alt > ust + EPS)) continue;
      const p = ust;
      const bos = Math.max(0, L - p - a.ust) + Math.max(0, L - p - b.ust);
      const erken = PROJE_ERKEN * ((S - 1) * a.u + (S - 2) * (b.u - a.u));
      const m = seritMaliyeti(L, p + a.dogal, 0, g.kati) + seritMaliyeti(L, p + b.dogal, bos, g.kati) + erken;
      const k = ind(2, b.e, b.u);
      if (m < (f[k] ?? Infinity) - 1e-12) {
        f[k] = m;
        bosT[k] = bos;
        secX[k] = a.e * (nj + 1) + a.u;
        secJ[k] = -1;
        suitT[k] = p;
      }
    }
  }
  for (let j = 2; j < S; j++) {
    for (let s = 0; s <= nx; s++) {
      for (let t = 0; t <= nj; t++) {
        const simdi = f[ind(j, s, t)] ?? Infinity;
        if (simdi === Infinity) continue;
        for (const c of secenekler(g, px, pj, j, s, t, 0)) {
          const bos = Math.max(0, L - c.ust);
          if (g.kati && bos > EPS) continue;
          const m = simdi + seritMaliyeti(L, c.dogal, bos, g.kati) + PROJE_ERKEN * (S - 1 - j) * (c.u - t);
          const k = ind(j + 1, c.e, c.u);
          if (m < (f[k] ?? Infinity) - 1e-12) {
            f[k] = m;
            bosT[k] = (bosT[ind(j, s, t)] ?? 0) + bos;
            secX[k] = s;
            secJ[k] = t;
            suitT[k] = suitT[ind(j, s, t)] ?? 0;
          }
        }
      }
    }
  }
  const son = ind(S, nx, nj);
  const maliyet = f[son] ?? Infinity;
  if (maliyet === Infinity) return null;
  const dilimler: Dilim[] = [];
  let e = nx;
  let u = nj;
  for (let j = S; j >= 3; j--) {
    const k = ind(j, e, u);
    const s = secX[k] ?? 0;
    const t = secJ[k] ?? 0;
    dilimler.unshift({ x0: s, x1: e, j0: t, j1: u });
    e = s;
    u = t;
  }
  const ilk = secX[ind(2, e, u)] ?? 0;
  const e0 = Math.floor(ilk / (nj + 1));
  const u0 = ilk % (nj + 1);
  dilimler.unshift({ x0: 0, x1: e0, j0: 0, j1: u0 }, { x0: e0, x1: e, j0: u0, j1: u });
  return { maliyet, bos: bosT[son] ?? 0, suit: suitT[son] ?? g.suit.alt, dilimler };
}

/** Oransal su doldurma: önce öncelikli birimler, sonra diğerleri; her biri `ust`'te kırpılır. Artan pay boş kalır. */
export function yasla(birimler: readonly Birim[], hedef: number): number[] {
  const w = birimler.map((b) => b.dogal);
  let fazla = hedef - w.reduce((t, x) => t + x, 0);
  for (const oncelik of [true, false]) {
    for (let tur = 0; tur < 32 && fazla > EPS; tur++) {
      const aktif = birimler.flatMap((b, i) => (b.oncelik === oncelik && (w[i] ?? 0) < b.ust - EPS ? [i] : []));
      const toplam = aktif.reduce((t, i) => t + (birimler[i]?.dogal ?? 0), 0);
      if (aktif.length === 0 || toplam <= 0) break;
      let kullanilan = 0;
      for (const i of aktif) {
        const b = birimler[i];
        const wi = w[i] ?? 0;
        if (!b) continue;
        const ek = Math.min(b.ust - wi, (fazla * b.dogal) / toplam);
        w[i] = wi + ek;
        kullanilan += ek;
      }
      fazla -= kullanilan;
      if (kullanilan < EPS) break;
    }
  }
  return w;
}

// Kat planı (kare düzen, 22 Kas 2026): satır sayısı R, satır uzunluğu L ve ortak alan bloğu sütunu k birlikte seçilir.
// Her satırın iki cephesi (kuzey/güney şeridi) iki yana yaslıdır: odalar L'yi tam doldurur (en çok 1,6×).
import {
  BOLGE_HUCRE, BOLGE_SUTUN_EN_COK, BOLGE_SUTUN_UST, EN_BOY_ALT, EN_BOY_UST, GENISLETME_UST, ODA_DERINLIK,
  OMURGA_GENISLIK, SATIR_DERINLIK,
} from './sabitler.js';
import { seritleriBol, yasla } from './seritDp.js';
import type { Birim, KesitKisiti, SeritCozumu } from './seritDp.js';
import type { Taraf } from './tipler.js';

export type { Birim } from './seritDp.js';

export interface KatOlcusu {
  /** Patron süiti ayak izinin doğal genişliği (kuzeyde patron, güneyde kişisel/toplantı). */
  readonly suit: number;
  /** Çekirdek; `gmBas` ise ilk birim GM'dir ve satır 0 kuzey şeridinde süitin hemen doğusunda kalır. */
  readonly cekirdek: readonly Birim[];
  readonly gmBas: boolean;
  /** Prestij Galerisi (satır 1'in başı). */
  readonly galeri: readonly Birim[];
  readonly diger: readonly Birim[];
  /** Şerit sonlarına (ortak alan bloğuna bitişik) giden proje odaları. */
  readonly proje: readonly Birim[];
}

export type BirimKaynagi = 'cekirdek' | 'galeri' | 'diger' | 'proje';

export interface SeritBirimi {
  readonly kaynak: BirimKaynagi;
  readonly indeks: number;
  readonly genislik: number;
}

export interface Serit {
  readonly satir: number;
  readonly taraf: Taraf;
  /** Şeridin başındaki patron süiti genişliği (yalnız satır 0); diğerlerinde 0. */
  readonly bas: number;
  readonly birimler: readonly SeritBirimi[];
  /** Doldurulamayan artık (yalnız gevşek planda > 0). */
  readonly bos: number;
}

export interface KatPlani {
  readonly satirSayisi: number;
  /** Batı omurgası genişliği (birden çok satırda; tek satırda 0). */
  readonly batiOmurga: number;
  /** Her şeridin uzunluğu; ortak alan bloğu `batiOmurga + satirUzunlugu`'nda başlar. */
  readonly satirUzunlugu: number;
  /** Yaslanmış patron süiti genişliği. */
  readonly suitGenislik: number;
  readonly bolgeSutun: number;
  readonly genislik: number;
  readonly derinlik: number;
  readonly seritler: readonly Serit[];
  /** Tüm şeritler tam dolu, ortak alan satırlara sığıyor ve W/D hedef aralıkta. */
  readonly kati: boolean;
}

const EPS = 1e-6;
const ADIM = 0.2;
const GEVSEK_L_ADET = 24;

interface Kaynakli {
  readonly kaynak: BirimKaynagi;
  readonly indeks: number;
  readonly birim: Birim;
}

interface Varyant {
  readonly xs: readonly Kaynakli[];
  /** Galeri düzeninde satır 0'ın çekirdek birim sayısı; düz akışta null. */
  readonly satir0: number | null;
}

interface AnaCozum {
  readonly cozum: SeritCozumu;
  readonly varyant: Varyant;
}

/** Bölge bloğunun genişliği (doğu omurgası dahil). */
export function blokGenisligi(sutun: number): number {
  return OMURGA_GENISLIK + sutun * BOLGE_HUCRE;
}

const batiOmurgasi = (r: number): number => (r > 1 ? OMURGA_GENISLIK : 0);
const etiketle = (kaynak: BirimKaynagi, l: readonly Birim[]): Kaynakli[] => l.map((birim, indeks) => ({ kaynak, indeks, birim }));

/** Galeri varsa satır 0 yalnız çekirdeğin ilk b odasını alır, taşan çekirdek galeriden sonra gelir. */
function varyantlar(o: KatOlcusu): Varyant[] {
  const c = etiketle('cekirdek', o.cekirdek);
  const d = etiketle('diger', o.diger);
  if (o.galeri.length === 0) return [{ xs: [...c, ...d], satir0: null }];
  const g = etiketle('galeri', o.galeri);
  const l: Varyant[] = [];
  for (let b = c.length; b >= (o.gmBas ? 1 : 0); b--) l.push({ xs: [...c.slice(0, b), ...g, ...c.slice(b), ...d], satir0: b });
  return l;
}

function toplam(l: readonly Birim[], f: (b: Birim) => number): number {
  return l.reduce((t, b) => t + f(b), 0);
}

/** Tek (R, L) için en iyi ana bölme (galeri düzeninde satır 0'ın çekirdek payı b denenir, büyükten küçüğe). */
function anaCoz(o: KatOlcusu, R: number, L: number, kati: boolean): AnaCozum | null {
  if (o.galeri.length > 0 && R < 2) return null;
  const P = o.suit;
  const js = o.proje;
  const jDogal = toplam(js, (b) => b.dogal);
  const jUst = toplam(js, (b) => b.ust);
  let enIyi: AnaCozum | null = null;
  for (const varyant of varyantlar(o)) {
    const xs = varyant.xs.map((k) => k.birim);
    // Hızlı alt/üst sınır: toplam doğal ≤ 2R·L ≤ toplam üst.
    const dogal = 2 * P + toplam(xs, (b) => b.dogal) + jDogal;
    const ust = 2 * GENISLETME_UST * P + toplam(xs, (b) => b.ust) + jUst;
    if (dogal > 2 * R * L + EPS || (kati && ust < 2 * R * L - EPS)) continue;
    const kesitler = new Map<number, KesitKisiti>();
    if (varyant.satir0 !== null) {
      kesitler.set(1, { tam: varyant.satir0 });
      kesitler.set(3, { enAz: varyant.satir0 + o.galeri.length });
    }
    const cozum = seritleriBol({
      uzunluk: L, seritSayisi: 2 * R, suit: { alt: P, ust: GENISLETME_UST * P }, xs, js, kati,
      ilkSeritEnAz: o.gmBas ? 1 : 0, kesitler,
    });
    if (!cozum) continue;
    if (kati) return { cozum, varyant };
    if (!enIyi || cozum.maliyet < enIyi.cozum.maliyet - 1e-9) enIyi = { cozum, varyant };
  }
  return enIyi;
}

function planKur(o: KatOlcusu, R: number, L: number, k: number, a: AnaCozum, derinlik: number, kati: boolean): KatPlani {
  const bati = batiOmurgasi(R);
  const seritler: Serit[] = a.cozum.dilimler.map((d, j) => {
    const parca: Kaynakli[] = [...a.varyant.xs.slice(d.x0, d.x1), ...etiketle('proje', o.proje).slice(d.j0, d.j1)];
    const bas = j < 2 ? a.cozum.suit : 0;
    const w = yasla(parca.map((q) => q.birim), L - bas);
    const dolu = bas + w.reduce((t, x) => t + x, 0);
    return {
      satir: Math.floor(j / 2), taraf: j % 2 === 0 ? 'kuzey' : 'guney', bas,
      birimler: parca.map((q, i) => ({ kaynak: q.kaynak, indeks: q.indeks, genislik: w[i] ?? q.birim.dogal })),
      bos: Math.max(0, L - dolu),
    };
  });
  return {
    satirSayisi: R, batiOmurga: bati, satirUzunlugu: L, suitGenislik: a.cozum.suit, bolgeSutun: k,
    genislik: bati + L + blokGenisligi(k), derinlik, seritler, kati,
  };
}

/** Plan seçiminde aranan satır sayısı üst sınırı. */
function satirUstu(o: KatOlcusu, enAzL: number): number {
  const tumUst = 2 * GENISLETME_UST * o.suit + toplam([...o.cekirdek, ...o.galeri, ...o.diger, ...o.proje], (b) => b.ust);
  return Math.max(o.galeri.length > 0 ? 2 : 1, Math.min(12, Math.floor(tumUst / (2 * enAzL) + EPS)));
}

/**
 * Saf, deterministik plan seçimi. Katı arama: k ∈ 1..3, ortak alan satırlara sığar (dD ≤ R·13,2), W/D ∈ [0,85; 1,18],
 * her şerit tam dolar; (R, k) başına en küçük uygun L. Seçim: en küçük |anaDerinlik − doğuDerinlik|, sonra kareye
 * yakınlık. Katı plan yoksa gevşek arama (k ≤ 8): boş zemin, en/boy sapması ve derinlik farkının ağırlıklı toplamı.
 */
export function katPlaniSec(o: KatOlcusu, doguDerinligi: (sutun: number) => number): KatPlani {
  const tum = [...o.cekirdek, ...o.galeri, ...o.diger, ...o.proje];
  const gm = o.gmBas ? (o.cekirdek[0]?.dogal ?? 0) : 0;
  const enAzL = Math.max(o.suit + gm, ...tum.map((b) => b.dogal));
  const dD = new Map<number, number>();
  const dogu = (k: number): number => {
    const v = dD.get(k) ?? doguDerinligi(k);
    dD.set(k, v);
    return v;
  };
  const onbellek = new Map<string, AnaCozum | null>();
  const coz = (R: number, L: number, kati: boolean): AnaCozum | null => {
    const anahtar = `${kati ? 'k' : 'g'}:${R}:${L.toFixed(3)}`;
    if (!onbellek.has(anahtar)) onbellek.set(anahtar, anaCoz(o, R, L, kati));
    return onbellek.get(anahtar) ?? null;
  };

  const Rust = satirUstu(o, enAzL);
  let kati: { plan: KatPlani; fark: number; kare: number } | null = null;
  for (let R = 1; R <= Rust; R++) {
    const anaD = R * SATIR_DERINLIK;
    const bati = batiOmurgasi(R);
    for (let k = 1; k <= BOLGE_SUTUN_UST; k++) {
      if (dogu(k) > anaD + EPS) continue;
      const blok = blokGenisligi(k);
      const alt = Math.max(EN_BOY_ALT * anaD - bati - blok, enAzL);
      const ust = EN_BOY_UST * anaD - bati - blok;
      for (let L = Math.ceil(alt / ADIM - EPS) * ADIM; L <= ust + EPS; L += ADIM) {
        const Lr = Math.round(L * 100) / 100;
        const a = coz(R, Lr, true);
        if (!a) continue;
        const plan = planKur(o, R, Lr, k, a, anaD, true);
        const fark = anaD - dogu(k);
        const kare = Math.abs(Math.log(plan.genislik / plan.derinlik));
        if (!kati || fark < kati.fark - EPS || (Math.abs(fark - kati.fark) <= EPS && kare < kati.kare - EPS)) {
          kati = { plan, fark, kare };
        }
        break;
      }
    }
  }
  if (kati) return kati.plan;
  return gevsekPlan(o, enAzL, Rust, dogu, coz);
}

function gevsekPlan(
  o: KatOlcusu, enAzL: number, Rust: number, dogu: (k: number) => number,
  coz: (R: number, L: number, kati: boolean) => AnaCozum | null,
): KatPlani {
  const tumDogal = toplam([...o.cekirdek, ...o.galeri, ...o.diger, ...o.proje], (b) => b.dogal);
  // Güvenli L: satır 0 tüm çekirdeği, satır 1 galeri + diğerlerini, proje her şeridi tek başına alabilir.
  const guvenli = Math.max(
    enAzL, o.suit + toplam(o.cekirdek, (b) => b.dogal) + toplam(o.proje, (b) => b.dogal),
    toplam([...o.galeri, ...o.diger, ...o.proje], (b) => b.dogal), o.galeri.length > 0 ? 0 : o.suit + tumDogal,
  );
  const Rson = Math.min(12, Math.max(Rust + 1, Math.ceil(dogu(BOLGE_SUTUN_EN_COK) / SATIR_DERINLIK)));
  let enIyi: { plan: KatPlani; puan: number } | null = null;
  for (let R = o.galeri.length > 0 ? 2 : 1; R <= Rson; R++) {
    const anaD = R * SATIR_DERINLIK;
    const bati = batiOmurgasi(R);
    const Lust = Math.max(enAzL, EN_BOY_UST * Math.max(anaD, dogu(1)) - bati - blokGenisligi(1), tumDogal / (2 * R));
    const adaylar = new Set<number>([Math.round(guvenli * 100) / 100]);
    for (let i = 0; i < GEVSEK_L_ADET; i++) {
      adaylar.add(Math.round((enAzL + ((Lust - enAzL) * i) / Math.max(1, GEVSEK_L_ADET - 1)) * 100) / 100);
    }
    for (const L of [...adaylar].sort((a, b) => a - b)) {
      const a = coz(R, L, false);
      if (!a) continue;
      for (let k = 1; k <= BOLGE_SUTUN_EN_COK; k++) {
        const D = Math.max(anaD, dogu(k));
        const W = bati + L + blokGenisligi(k);
        const bos = (a.cozum.bos * ODA_DERINLIK + Math.max(0, dogu(k) - anaD) * (bati + L)) / ((bati + L) * D);
        const oran = Math.log(W / D);
        const sapma = Math.max(0, Math.log(EN_BOY_ALT) - oran, oran - Math.log(EN_BOY_UST));
        const puan = 10 * bos + 10 * sapma + (0.2 * Math.abs(anaD - dogu(k))) / D + Math.max(0, k - BOLGE_SUTUN_UST);
        if (!enIyi || puan < enIyi.puan - 1e-9) enIyi = { plan: planKur(o, R, L, k, a, D, false), puan };
      }
    }
  }
  if (!enIyi) throw new Error('Kat planı kurulamadı');
  return enIyi.plan;
}

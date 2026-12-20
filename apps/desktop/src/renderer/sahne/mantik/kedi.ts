// Ofis kedisi Kraker (30 Kas 2026, kullanıcının isteği): bütün ofisi dolaşır, en çok patron süitinde takılır, uyumaya
// hep Patron Odası'ndaki minderine gelir. Saf durum makinesi: tohumlu rastgele, zaman çağırandan. Yol yalnız navGraph
// düğümlerinden; oda içindeki duraklara kapı düğümünden ara noktalarla girilir (mobilyanın içinden geçmez). Three'siz.
import { komsulukKur, yolBul } from '@ofis/yerlesim';
import type { Komsuluk, NavDugumTuru, Nokta, Oda, Yerlesim } from '@ofis/yerlesim';
import { don, odaCercevesi } from '../kur/dekorYardim.js';
import { patronBolgeleri } from '../kur/odaDekor.js';
import { yolNoktasi } from './yol.js';

export type KediDurumu = 'yuruyor' | 'oturuyor' | 'uyuyor';

/** Kedi insanlardan (1,8 m/s) biraz hızlı yürür. */
export const KEDI_HIZI = 2.2;
/** Hedeflerin bu oranı patron süitinden seçilir. */
export const PATRON_ORANI = 0.6;
const SN = 1000;
const OTURMA_MS: readonly [number, number] = [20 * SN, 60 * SN];
const UYKU_MS: readonly [number, number] = [120 * SN, 300 * SN];
/** Bu kadar gezintiden sonra minderine döner. */
const GEZINTI: readonly [number, number] = [2, 5];
/** Yerel gece: 22.00–08.00 arası minderinde uyur. */
const GECE_BAS = 22;
const GECE_SON = 8;
/** Gezinti durağı olabilen düğümler (koltuk ve sıra düğümleri mobilyaya denk gelebilir). */
const DURAK_TURLERI: ReadonlySet<NavDugumTuru> = new Set(['oda-kapi', 'teslim', 'koridor', 'kanat-giris', 'omurga', 'bolge-kapi']);

export interface KediDuragi {
  /** Yola bağlandığı navGraph düğümü. */
  readonly dugum: string;
  /** Düğümden durağa ara noktalar (oda içi). */
  readonly ara: readonly Nokta[];
  readonly nokta: Nokta;
  /** Patron süitinde (Patron Odası ya da onun kanadı). */
  readonly patron: boolean;
}

export interface KediYerleri {
  /** Minder: Patron Odası'nda, patron masasının batı yanında. */
  readonly yatak: KediDuragi;
  readonly patron: readonly KediDuragi[];
  readonly diger: readonly KediDuragi[];
  /** Yerleşim yolca aynı mı karşılaştırması için. */
  readonly anahtar: string;
}

export interface KediAni {
  readonly x: number;
  readonly z: number;
  /** Bakış yönü (0 = +z). */
  readonly yon: number;
  readonly durum: KediDurumu;
  /** Minderinde mi (minder yüksekliği için). */
  readonly minderde: boolean;
  /** Yürüyüş başından beri saniye (adım evresi). */
  readonly evre: number;
}

/** Tohumlu rastgele (mulberry32): [0, 1). */
export function tohumluRastgele(tohum: number): () => number {
  let a = tohum >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function geceMi(saat: number): boolean {
  return saat >= GECE_BAS || saat < GECE_SON;
}

function noktaMi(a: Nokta, b: Nokta): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6;
}

/** Patron Odası içindeki duraklar; ölçüler odaDekor `patronBolgeleri` ile aynı yerel çerçeveden. */
function odaDuraklari(o: Oda, kapi: string): { yatak: KediDuragi; diger: KediDuragi[] } {
  const c = odaCercevesi(o);
  const b = patronBolgeleri(o);
  const W = c.genislik / 2;
  const D = c.derinlik;
  // Masa yanları: misafir koltuklarının arkasından (masanın önü) ara noktayla iner, masanın içinden geçmez.
  const yan = (s: number): KediDuragi => {
    const lx = b.mx + s * (b.mw / 2 + 0.45);
    return { dugum: kapi, ara: [don(c, lx, b.mlz + 1.5)], nokta: don(c, lx, b.mlz - 0.4), patron: true };
  };
  const dogrudan = (lx: number, lz: number): KediDuragi => ({ dugum: kapi, ara: [], nokta: don(c, lx, lz), patron: true });
  return { yatak: yan(-1), diger: [yan(1), dogrudan(b.mx, b.mlz + 1.75), dogrudan(-W * 0.4, D - 0.8), dogrudan(W * 0.4, D - 0.8)] };
}

/** Kedinin durakları; Patron Odası yoksa null (kedi çizilmez). */
export function kediYerleri(y: Yerlesim): KediYerleri | null {
  const oda = y.odalar.find((o) => o.patron);
  if (!oda) return null;
  const komsuluk = komsulukKur(y.navGraph);
  if (!komsuluk.has(oda.kapiDugumu)) return null;
  // Yalnız minderden ulaşılabilen düğümler.
  const ulasilan = new Set([oda.kapiDugumu]);
  const kuyruk = [oda.kapiDugumu];
  for (let id = kuyruk.pop(); id !== undefined; id = kuyruk.pop()) {
    for (const k of komsuluk.get(id) ?? []) if (!ulasilan.has(k.hedef)) { ulasilan.add(k.hedef); kuyruk.push(k.hedef); }
  }
  const ic = odaDuraklari(oda, oda.kapiDugumu);
  const patron: KediDuragi[] = [ic.yatak, ...ic.diger];
  const diger: KediDuragi[] = [];
  for (const d of y.navGraph.dugumler) {
    if (!DURAK_TURLERI.has(d.tur) || !ulasilan.has(d.id)) continue;
    const suitte = d.kanatId === oda.kanatId;
    (suitte ? patron : diger).push({ dugum: d.id, ara: [], nokta: { x: d.x, z: d.z }, patron: suitte });
  }
  const s = oda.sinir;
  const anahtar = [oda.id, s.x0, s.z0, s.x1, s.z1, ...y.navGraph.dugumler.map((d) => `${d.id}@${d.x},${d.z}`)].join('|');
  return { yatak: ic.yatak, patron, diger, anahtar };
}

/** Ağırlıklı hedef: PATRON_ORANI ile patron süiti, kalanı ofisin geri kalanı; `haric` (bulunulan durak) seçilmez. */
export function durakSec(yerler: KediYerleri, rastgele: () => number, haric: KediDuragi | null): KediDuragi {
  const suz = (l: readonly KediDuragi[]) => l.filter((d) => d !== haric);
  const patron = suz(yerler.patron);
  const diger = suz(yerler.diger);
  const liste = (rastgele() < PATRON_ORANI && patron.length > 0) || diger.length === 0 ? patron : diger;
  return liste[Math.floor(rastgele() * liste.length)] ?? yerler.yatak;
}

/** Bir duraktan ötekine nokta dizisi: ara noktalardan geri çık, navGraph, hedefin ara noktaları. Yol yoksa null. */
export function kediYolu(y: Yerlesim, komsuluk: Komsuluk, a: KediDuragi, b: KediDuragi): Nokta[] | null {
  const yol = a.dugum === b.dugum ? null : yolBul(y.navGraph, a.dugum, b.dugum, komsuluk);
  const dugum = y.navGraph.dugumler.find((d) => d.id === a.dugum);
  if (!dugum || (a.dugum !== b.dugum && !yol)) return null;
  const orta = yol?.noktalar ?? [{ x: dugum.x, z: dugum.z }];
  const ham = [a.nokta, ...[...a.ara].reverse(), ...orta, ...b.ara, b.nokta];
  return ham.filter((n, i) => i === 0 || !noktaMi(n, ham[i - 1] ?? n));
}

function uzunluk(noktalar: readonly Nokta[]): number {
  let u = 0;
  for (let i = 1; i < noktalar.length; i++) {
    const a = noktalar[i - 1];
    const b = noktalar[i];
    if (a && b) u += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return u;
}

/**
 * Durum makinesi. Kare yalnız yürürken gerekir (`aktif`); oturma ve uyku uzun, yürüyüş kısa: sahne isteğe bağlı
 * çizildiği için durağan kedi kare döngüsünü açık tutmaz. Azaltılmış harekette ve gece minderinde uyur.
 */
export class KediBeyni {
  readonly #rastgele: () => number;
  #y: Yerlesim | null = null;
  #komsuluk: Komsuluk = new Map();
  #yerler: KediYerleri | null = null;
  #durum: KediDurumu = 'uyuyor';
  #durak: KediDuragi | null = null;
  #yol: readonly Nokta[] = [];
  #bas = 0;
  #sure = 1;
  #bitis = 0;
  #gezinti = 0;
  #sinir = GEZINTI[0];
  #konum = { x: 0, z: 0, yon: 0 };

  constructor(tohum = 1) {
    this.#rastgele = tohumluRastgele(tohum);
  }

  get aktif(): boolean { return this.#yerler !== null && this.#durum === 'yuruyor'; }
  get durum(): KediDurumu { return this.#durum; }
  /** Bulunulan ya da yürünen durak. */
  get durak(): KediDuragi | null { return this.#durak; }
  get yerler(): KediYerleri | null { return this.#yerler; }

  #aralik(a: readonly [number, number]): number {
    return a[0] + this.#rastgele() * (a[1] - a[0]);
  }

  /** Yerleşim değişti: yolca aynıysa durum sürer; değilse kedi minderinde uyanık başlar. */
  yerlesimAyarla(y: Yerlesim, simdi: number): void {
    if (y === this.#y) return;
    this.#y = y;
    const yeni = kediYerleri(y);
    const ilk = this.#yerler === null && this.#durak === null;
    if (yeni !== null && yeni.anahtar === this.#yerler?.anahtar) return;
    this.#yerler = yeni;
    this.#komsuluk = komsulukKur(y.navGraph);
    if (!yeni) return;
    this.#minder(simdi, ilk ? UYKU_MS : OTURMA_MS);
  }

  #minder(simdi: number, sure: readonly [number, number]): void {
    const yatak = this.#yerler?.yatak;
    if (!yatak) return;
    this.#durak = yatak;
    this.#durum = 'uyuyor';
    this.#konum = { ...yatak.nokta, yon: this.#konum.yon };
    this.#yol = [];
    this.#bitis = simdi + this.#aralik(sure);
    this.#gezinti = 0;
    this.#sinir = Math.round(this.#aralik(GEZINTI));
  }

  #yuru(hedef: KediDuragi, simdi: number): void {
    const y = this.#y;
    const nereden = this.#durak;
    const yol = y && nereden ? kediYolu(y, this.#komsuluk, nereden, hedef) : null;
    if (!yol || yol.length < 2) {
      this.#minder(simdi, OTURMA_MS);
      return;
    }
    this.#durak = hedef;
    this.#yol = yol;
    this.#durum = 'yuruyor';
    this.#bas = simdi;
    this.#sure = Math.max(1, (uzunluk(yol) / KEDI_HIZI) * SN);
  }

  #vardi(simdi: number): void {
    const d = this.#durak;
    if (!d) return;
    this.#konum = { ...d.nokta, yon: this.#konum.yon };
    this.#yol = [];
    if (d === this.#yerler?.yatak) {
      this.#minder(simdi, UYKU_MS);
      return;
    }
    this.#durum = 'oturuyor';
    this.#bitis = simdi + this.#aralik(OTURMA_MS);
    this.#gezinti++;
  }

  /** `saat`: yerel saat (0–24, kesirli). Patron Odası yoksa null. */
  adim(simdi: number, saat: number, azalt: boolean): KediAni | null {
    const yerler = this.#yerler;
    if (!yerler) return null;
    if (azalt) {
      if (this.#durak !== yerler.yatak || this.#durum !== 'uyuyor') this.#minder(simdi, UYKU_MS);
    } else if (this.#durum === 'yuruyor') {
      const oran = (simdi - this.#bas) / this.#sure;
      if (oran >= 1) this.#vardi(simdi);
      else this.#konum = yolNoktasi(this.#yol, oran);
    } else if (geceMi(saat)) {
      if (this.#durak !== yerler.yatak) this.#yuru(yerler.yatak, simdi);
      else this.#durum = 'uyuyor';
    } else if (simdi >= this.#bitis) {
      this.#yuru(this.#gezinti >= this.#sinir ? yerler.yatak : durakSec(yerler, this.#rastgele, this.#durak), simdi);
    }
    const minderde = this.#durum !== 'yuruyor' && this.#durak === yerler.yatak;
    const evre = this.#durum === 'yuruyor' ? (simdi - this.#bas) / SN : 0;
    return { ...this.#konum, durum: this.#durum, minderde, evre };
  }
}

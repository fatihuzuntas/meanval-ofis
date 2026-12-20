// Ölçüler (plan §12.2). Tüm değerler metre.
import type { Dikdortgen, NavDugum, NavDugumTuru, NavKenar } from './tipler.js';

export const KORIDOR_GENISLIK = 3.2;
export const ODA_DERINLIK = 5.0;
export const ODA_MIN_GENISLIK = 4.8;
export const KOLTUK_ARALIK = 1.6;
export const ODA_KENAR_PAYI = 1.0;
export const KAPI_GENISLIK = 1.4;
export const OMURGA_GENISLIK = 2.4;
/** Bir kanat satırının derinliği: koridor + iki oda sırası. */
export const SATIR_DERINLIK = KORIDOR_GENISLIK + 2 * ODA_DERINLIK;
/** Binanın kuzey dış duvarı (satır 0'ın koridoru z = 0'da). */
export const BINA_Z0 = -(KORIDOR_GENISLIK / 2 + ODA_DERINLIK);
/** Ortak alan bloğunda bir bölge sütununun genişliği. */
export const BOLGE_HUCRE = 4.2;
/** Ortak alan bölge sütunu: olağan seçim 1..BOLGE_SUTUN_UST; hiçbir plan sığmazsa BOLGE_SUTUN_EN_COK'a kadar. */
export const BOLGE_SUTUN_UST = 3;
export const BOLGE_SUTUN_EN_COK = 8;
/** Bina en/boy (W/D) hedef aralığı. */
export const EN_BOY_ALT = 0.85;
export const EN_BOY_UST = 1.18;
/** Satır yaslamada bir oda doğal genişliğinin en çok bu katına genişler. */
export const GENISLETME_UST = 1.6;
export const POD_GENISLIK = 3.6;
export const POD_DERINLIK = 3.2;
export const KANEPE_GRUP_KOLTUK = 3;
export const RAF_KAT = 4;
export const RAF_KAT_KUTU = 5;
export const RAF_KAPASITE = RAF_KAT * RAF_KAT_KUTU;
export const KARTLIK_KAPASITE = 24;
/** Patron odası: GM odasının (4,8 m) iki katı. */
export const PATRON_ODA_GENISLIK = 2 * ODA_MIN_GENISLIK;
/** Prestijli kurumun temsil odasının en az genişliği (standart odanın 1,375 katı). */
export const PRESTIJ_ODA_GENISLIK = 6.6;
/** Yeni İş bölgesinde dolu podlara ek olarak her zaman hazır duran boş pod sayısı. */
export const YENI_IS_MIN_MASA = 3;
/** Ortak proje odası (YAML ya da sentetik) başına proje sorumlusu. */
export const PROJE_ODASI_KAPASITE = 4;
/** Örtük yerleşimde kurum odası başına proje sorumlusu; dolunca "Ekip N" taşma odası açılır. */
export const KURUM_ODASI_KAPASITE = 6;

/** Oda genişlik formülü: `max(4,8, ceil(n/2) × 1,6 + 2,0)`. */
export function odaGenisligi(oturan: number): number {
  return Math.max(ODA_MIN_GENISLIK, Math.ceil(oturan / 2) * KOLTUK_ARALIK + 2 * ODA_KENAR_PAYI);
}

/** Snapshot kararlılığı için iki ondalık. */
export function yuvarla(d: number): number {
  const r = Math.round(d * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

export function dikdortgen(x0: number, z0: number, x1: number, z1: number): Dikdortgen {
  return { x0: yuvarla(x0), z0: yuvarla(z0), x1: yuvarla(x1), z1: yuvarla(z1) };
}

/** navGraph'ı adım adım kuran küçük yardımcı; yinelenen düğüm ya da kenar kabul etmez. */
export class GrafKurucu {
  readonly dugumler: NavDugum[] = [];
  readonly kenarlar: NavKenar[] = [];
  readonly #idler = new Map<string, NavDugum>();
  readonly #kenarAnahtarlari = new Set<string>();

  dugum(id: string, tur: NavDugumTuru, x: number, z: number, kanatId: string | null = null): string {
    if (this.#idler.has(id)) throw new Error(`Yinelenen navGraph düğümü: ${id}`);
    const d: NavDugum = { id, tur, x: yuvarla(x), z: yuvarla(z), kanatId };
    this.#idler.set(id, d);
    this.dugumler.push(d);
    return id;
  }

  var(id: string): boolean {
    return this.#idler.has(id);
  }

  kenar(a: string, b: string): void {
    const da = this.#idler.get(a);
    const db = this.#idler.get(b);
    if (!da || !db) throw new Error(`Tanımsız düğüme kenar: ${a} – ${b}`);
    if (a === b) return;
    const anahtar = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    if (this.#kenarAnahtarlari.has(anahtar)) return;
    this.#kenarAnahtarlari.add(anahtar);
    this.kenarlar.push({ a, b, uzunluk: yuvarla(Math.hypot(da.x - db.x, da.z - db.z)) });
  }
}

// Sahne modelinin yönetmene verdiği istekler ve tek seferlik efektler.
import type { Gosterim } from './gorsel.js';

export type ProjeYasami = 'aktif' | 'gecici' | 'beklemede' | 'arsiv';

/** Yürüyüş hedefi; yol ve süre yerleşimden (navGraph) hesaplanır. */
export type YuruHedefi =
  | { readonly tur: 'teslim'; readonly calisanId: string }
  | { readonly tur: 'yer'; readonly projeId: string; readonly yasam: ProjeYasami }
  | { readonly tur: 'arsiv-kapisi' }
  /** Limitte kahve köşesine yürüyüş (M12) ve oradan kendi koltuğuna dönüş. */
  | { readonly tur: 'kahve' }
  | { readonly tur: 'koltuk' };

export type Efekt =
  | { readonly tur: 'yuru'; readonly karakterId: string; readonly hedef: YuruHedefi; readonly sureMs: number; readonly donus: boolean }
  | { readonly tur: 'isik-izi'; readonly kaynak: string; readonly hedef: string }
  | { readonly tur: 'pod-kur' | 'pod-kaldir' | 'kutu-belir' | 'kutu-son'; readonly projeId: string }
  | { readonly tur: 'uygulama'; readonly projeId: string; readonly port: number | null }
  | { readonly tur: 'ipucu'; readonly projeId: string; readonly metin: string | null }
  /** Koşu çıktısı (M4 kabul 4): üreten karakterin üstünde küçük resim önizlemesi. */
  | { readonly tur: 'artefakt'; readonly karakterId: string; readonly artifactId: string; readonly kind: string };

export interface KarakterIstegi {
  readonly tur: 'karakter';
  readonly karakterId: string;
  readonly gosterim: Gosterim;
  /** Balonun ömrü; yoksa durum sürdükçe görünür. */
  readonly balonMs?: number;
  /** Durumun ömrü; dolunca `sonra` gösterilir. */
  readonly sureMs?: number;
  readonly sonra?: Gosterim;
  /** Yürüyüş: süre yönetmence hesaplanır ve `sureMs` olur. */
  readonly yuruyus?: YuruHedefi;
  /** Gidip dönen yürüyüş (GM teslimi): süre iki katı. */
  readonly donus?: boolean;
}

/** Teslim kapısı: teslim eden (GM ya da İş Kabul) varana dek hedefin yeni görseli başlamaz. */
export interface TeslimIstegi {
  readonly tur: 'teslim';
  /** Teslim eden karakter (GM ya da İş Kabul). */
  readonly gmId: string;
  readonly hedefId: string;
}

export type ModelCiktisi = KarakterIstegi | TeslimIstegi | { readonly tur: 'efekt'; readonly efekt: Efekt };

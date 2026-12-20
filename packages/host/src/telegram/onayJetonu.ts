// Telefona düşen onay kartlarının tek kullanımlık opak jetonları (K3). Bellek içi: host yeniden
// başlayınca jetonlar düşer (PIN oturumu da kapanır; tutarlı). Jeton kart kimliği taşımaz.
import { opakJetonUret } from './jeton.js';

export type OnayKartTuru = 'kalkan' | 'plan' | 'uzaktan' | 'coolify';
export type OnayKarari = 'onayla' | 'reddet';

export interface OnayJetonKaydi<T extends string = OnayKartTuru> {
  tur: T;
  hedefId: string;
  karar: OnayKarari;
  bitis: number;
}

export const ONAY_JETONU_OMRU_MS = 10 * 60_000;
const EN_COK = 200;

export interface OnayJetonSecenekleri {
  saat?: () => number;
  omurMs?: number;
  uret?: () => string;
}

/** `T`: kart türü kümesi (telefon köprüsü `calistir` kartını da ekler). */
export class OnayJetonDeposu<T extends string = OnayKartTuru> {
  readonly #saat: () => number;
  readonly #omurMs: number;
  readonly #uret: () => string;
  readonly #kayitlar = new Map<string, OnayJetonKaydi<T>>();

  constructor(s: OnayJetonSecenekleri = {}) {
    this.#saat = s.saat ?? Date.now;
    this.#omurMs = Math.max(1, s.omurMs ?? ONAY_JETONU_OMRU_MS);
    this.#uret = s.uret ?? (() => opakJetonUret());
  }

  get boyut(): number {
    return this.#kayitlar.size;
  }

  /** Kart için yeni jeton; aynı kartın eski jetonları kalır (kardeşler `hedefKapat` ile düşer). */
  uret(tur: T, hedefId: string, karar: OnayKarari): string {
    const jeton = this.#uret();
    this.#kayitlar.set(jeton, { tur, hedefId, karar, bitis: this.#saat() + this.#omurMs });
    for (const eski of this.#kayitlar.keys()) {
      if (this.#kayitlar.size <= EN_COK) break;
      this.#kayitlar.delete(eski);
    }
    return jeton;
  }

  /** Jetona bakar ama tüketmez (süresi dolmuşsa yok sayılır). */
  bak(jeton: string, simdi: number = this.#saat()): OnayJetonKaydi<T> | null {
    const k = this.#kayitlar.get(jeton);
    if (k === undefined) return null;
    if (k.bitis <= simdi) {
      this.#kayitlar.delete(jeton);
      return null;
    }
    return k;
  }

  /** Tek kullanımlık tüketim: kayıt ve aynı karttaki kardeş jeton birlikte düşer. */
  tuket(jeton: string, simdi: number = this.#saat()): OnayJetonKaydi<T> | null {
    const k = this.bak(jeton, simdi);
    if (k === null) return null;
    this.hedefKapat(k.tur, k.hedefId);
    return k;
  }

  /** Kartın süresi dolmamış jetonu var mı (yoksa telefondaki düğmeler ölüdür). */
  canliMi(tur: T, hedefId: string, simdi: number = this.#saat()): boolean {
    for (const k of this.#kayitlar.values()) if (k.tur === tur && k.hedefId === hedefId && k.bitis > simdi) return true;
    return false;
  }

  hedefKapat(tur: T, hedefId: string): void {
    for (const [j, k] of [...this.#kayitlar]) if (k.tur === tur && k.hedefId === hedefId) this.#kayitlar.delete(j);
  }

  temizle(): void {
    this.#kayitlar.clear();
  }
}

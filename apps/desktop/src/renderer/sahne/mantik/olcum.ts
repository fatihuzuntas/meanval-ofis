// Kare ölçümü (plan §12.9, M4 kabul 3): çizim, üçgen, DOM etiketi ve p95 kare süresi. Three'siz.
import { BUTCE } from './sabitler.js';

/** Bu aralıktan uzun boşluk ölçüme girmez (talep üzerine çizimde boşta bekleme). */
export const KESINTISIZ_UST_MS = 250;
const PENCERE = 1200;

export interface OlcumOzeti {
  readonly kare: number;
  readonly p95Ms: number | null;
  readonly ortalamaMs: number | null;
  /** Kare işi (CPU: sahne adımı + çizim komutları + etiketler) p95; GPU süresi dahil değil. */
  readonly p95IsMs: number | null;
  readonly sonCizim: number;
  readonly sonUcgen: number;
  readonly sonEtiket: number;
  readonly enCokCizim: number;
  readonly enCokUcgen: number;
  readonly enCokEtiket: number;
  readonly butceIcinde: boolean;
}

/** Sıralı dizide yüzdelik (en yakın sıra yöntemi). */
export function yuzdelik(degerler: readonly number[], p: number): number | null {
  if (degerler.length === 0) return null;
  const s = [...degerler].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[i] ?? null;
}

export class KareOlcer {
  readonly #araliklar: number[] = [];
  readonly #isler: number[] = [];
  #kare = 0;
  #sonAn: number | null = null;
  #son = { cizim: 0, ucgen: 0, etiket: 0 };
  #enCok = { cizim: 0, ucgen: 0, etiket: 0 };

  /** Çizilen her karede çağrılır; `an` ms (performance.now). */
  kaydet(an: number, cizim: number, ucgen: number, etiket: number, isMs?: number): void {
    this.#kare++;
    if (isMs !== undefined && isMs >= 0) {
      this.#isler.push(isMs);
      if (this.#isler.length > PENCERE) this.#isler.shift();
    }
    if (this.#sonAn !== null) {
      const ara = an - this.#sonAn;
      if (ara > 0 && ara <= KESINTISIZ_UST_MS) {
        this.#araliklar.push(ara);
        if (this.#araliklar.length > PENCERE) this.#araliklar.shift();
      }
    }
    this.#sonAn = an;
    this.#son = { cizim, ucgen, etiket };
    this.#enCok = {
      cizim: Math.max(this.#enCok.cizim, cizim),
      ucgen: Math.max(this.#enCok.ucgen, ucgen),
      etiket: Math.max(this.#enCok.etiket, etiket),
    };
  }

  /** Kaydedilen (çizilen) kare sayısı: odak dışı sıfır fps testi bunun artmadığına bakar. */
  get kare(): number {
    return this.#kare;
  }

  sifirla(): void {
    this.#araliklar.length = 0;
    this.#isler.length = 0;
    this.#kare = 0;
    this.#sonAn = null;
    this.#enCok = { cizim: 0, ucgen: 0, etiket: 0 };
  }

  ozet(): OlcumOzeti {
    const p95 = yuzdelik(this.#araliklar, 95);
    const ort = this.#araliklar.length === 0 ? null : this.#araliklar.reduce((a, b) => a + b, 0) / this.#araliklar.length;
    return {
      kare: this.#kare,
      p95Ms: p95,
      ortalamaMs: ort,
      p95IsMs: yuzdelik(this.#isler, 95),
      sonCizim: this.#son.cizim,
      sonUcgen: this.#son.ucgen,
      sonEtiket: this.#son.etiket,
      enCokCizim: this.#enCok.cizim,
      enCokUcgen: this.#enCok.ucgen,
      enCokEtiket: this.#enCok.etiket,
      butceIcinde: this.#enCok.cizim <= BUTCE.cizim && this.#enCok.ucgen <= BUTCE.ucgen && this.#enCok.etiket <= BUTCE.domEtiket
        && (p95 === null || p95 <= BUTCE.p95Ms),
    };
  }
}

export function ozetMetni(o: OlcumOzeti): string {
  const ms = (d: number | null) => (d === null ? '–' : d.toFixed(1));
  return `çizim ${o.sonCizim} (en çok ${o.enCokCizim}) · üçgen ${Math.round(o.sonUcgen / 100) / 10}k (en çok ${Math.round(o.enCokUcgen / 100) / 10}k)`
    + ` · etiket ${o.sonEtiket} · p95 ${ms(o.p95Ms)} ms (iş ${ms(o.p95IsMs)} ms) · ort ${ms(o.ortalamaMs)} ms · ${o.kare} kare`;
}

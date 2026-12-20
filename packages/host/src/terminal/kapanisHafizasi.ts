// Kapanan terminallerin süreli özeti (durum, çıkış kodu, nesil); içerik tutulmaz, yalnız RAM'de.
import type { TerminalKapanisOzeti } from '@ofis/contracts';

export type TerminalKapanisKaydi = TerminalKapanisOzeti & { nesil: number };

export class KapanisHafizasi {
  readonly #kayitlar = new Map<string, { ozet: TerminalKapanisKaydi; son: number }>();
  readonly #sureMs: number;
  readonly #sinir: number;
  readonly #saat: () => number;

  constructor(sec: { sureMs?: number; sinir?: number; saat?: () => number } = {}) {
    this.#sureMs = sec.sureMs ?? 10 * 60_000;
    this.#sinir = sec.sinir ?? 256;
    this.#saat = sec.saat ?? (() => Date.now());
  }

  kaydet(termId: string, { durum, cikisKodu, nesil }: TerminalKapanisKaydi): void {
    this.#kayitlar.delete(termId);
    const ozet = { durum, nesil, ...(cikisKodu === undefined ? {} : { cikisKodu }) };
    this.#kayitlar.set(termId, { ozet, son: this.#saat() + this.#sureMs });
    if (this.#kayitlar.size > this.#sinir) {
      const enEski = this.#kayitlar.keys().next();
      if (!enEski.done) this.#kayitlar.delete(enEski.value);
    }
  }

  al(termId: string): TerminalKapanisKaydi | undefined {
    const kayit = this.#kayitlar.get(termId);
    if (kayit === undefined) return undefined;
    if (this.#saat() < kayit.son) return { ...kayit.ozet };
    this.#kayitlar.delete(termId);
    return undefined;
  }

  sil(termId: string): void { this.#kayitlar.delete(termId); }
  temizle(): void { this.#kayitlar.clear(); }
}

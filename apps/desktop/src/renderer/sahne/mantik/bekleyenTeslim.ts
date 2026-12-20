// Hedefi henüz sahnede olmayan İş Kabul teslimi (kusur 4, SIR-01): `intake.teslim` yeni projenin host girdisine
// yansımasından önce gelir. Olay kısa süre tutulur; girdi yenilenip hedef karakter kurulunca yönetmene verilir.
import type { Olay } from '@ofis/contracts';

/** Bu süreden eski teslim oynatılmaz (gerçek ms). */
export const TESLIM_OMRU_MS = 15_000;
const EN_COK = 8;

function hedefler(olay: Readonly<Record<string, unknown>>): string[] {
  return [olay['hedefCalisanId'], olay['projeId']].filter((d): d is string => typeof d === 'string' && d.length > 0);
}

export class BekleyenTeslimler {
  #liste: { readonly olay: Olay; readonly zaman: number }[] = [];

  /** Teslimin hedefi sahnede yoksa tutar ve true döner; diğer olaylar ve hedefi kurulu teslim tutulmaz. */
  tut(olay: Olay, varMi: (id: string) => boolean, simdi: number): boolean {
    if (olay.type !== 'intake.teslim') return false;
    const adaylar = hedefler(olay);
    if (adaylar.length === 0 || adaylar.some(varMi)) return false;
    this.#liste = [...this.#liste.filter((b) => simdi - b.zaman < TESLIM_OMRU_MS), { olay, zaman: simdi }].slice(-EN_COK);
    return true;
  }

  /** Hedefi artık kurulu olanları geliş sırasıyla çıkarır; süresi dolanlar düşer, kalanlar bekler. */
  al(varMi: (id: string) => boolean, simdi: number): Olay[] {
    const hazir: Olay[] = [];
    this.#liste = this.#liste.filter((b) => {
      if (simdi - b.zaman >= TESLIM_OMRU_MS) return false;
      if (!hedefler(b.olay).some(varMi)) return true;
      hazir.push(b.olay);
      return false;
    });
    return hazir;
  }

  temizle(): void {
    this.#liste = [];
  }
}

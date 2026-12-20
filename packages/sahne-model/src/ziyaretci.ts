// Dış CLI ziyaretçileri (plan §16 M7, §20.5): ofis dışında açılmış claude/codex/agy süreci girişteki
// terminalde kimliksiz bir ziyaretçi olarak görünür. Olay yalnız sağlayıcı ve isteğe bağlı proje taşır;
// PID, argv ya da oturum kimliği yoktur. Sahnede sabit sayıda yuva vardır; taşanlar sırada bekler.

export type ZiyaretciSaglayici = 'claude' | 'codex' | 'agy';

export const ZIYARETCI_SAYISI = 3;
export const ZIYARETCI_IDLERI: readonly string[] = Array.from({ length: ZIYARETCI_SAYISI }, (_, i) => `ziyaretci:${i + 1}`);
const IDLER: ReadonlySet<string> = new Set(ZIYARETCI_IDLERI);

export const SAGLAYICI_ADI: Readonly<Record<ZiyaretciSaglayici, string>> = { claude: 'Claude', codex: 'Codex', agy: 'agy' };

export function ziyaretciMi(id: string): boolean {
  return IDLER.has(id);
}

export function saglayiciMi(d: unknown): d is ZiyaretciSaglayici {
  return d === 'claude' || d === 'codex' || d === 'agy';
}

export interface ZiyaretciBilgisi {
  readonly saglayici: ZiyaretciSaglayici;
  readonly projeId: string | null;
}

const ayni = (a: ZiyaretciBilgisi, b: ZiyaretciBilgisi): boolean => a.saglayici === b.saglayici && a.projeId === b.projeId;

export class Ziyaretciler {
  readonly #yuvalar = new Map<string, ZiyaretciBilgisi>();
  /** Yuva yokken gelenler: yuva boşalınca sırayla yerleşir. */
  readonly #sira: ZiyaretciBilgisi[] = [];

  bilgi(id: string): ZiyaretciBilgisi | undefined {
    return this.#yuvalar.get(id);
  }

  get sayi(): number {
    return this.#yuvalar.size + this.#sira.length;
  }

  /** Yerleştiği yuva; yuvalar doluysa null (sırada). */
  geldi(z: ZiyaretciBilgisi): string | null {
    const bos = ZIYARETCI_IDLERI.find((id) => !this.#yuvalar.has(id));
    if (bos === undefined) {
      this.#sira.push(z);
      return null;
    }
    this.#yuvalar.set(bos, z);
    return bos;
  }

  /**
   * Eşleşen ziyaretçiyi çıkarır: önce sıradaki (görünmeyen) eşleşen, sonra yuvadaki; projesi tutmuyorsa aynı
   * sağlayıcının herhangi biri. Dönen: boşalan yuva ve (varsa) oraya sıradan yerleşen.
   */
  gitti(z: ZiyaretciBilgisi): { readonly yuva: string; readonly yeni: ZiyaretciBilgisi | null } | null {
    const siraTam = this.#sira.findIndex((s) => ayni(s, z));
    if (siraTam >= 0) {
      this.#sira.splice(siraTam, 1);
      return null;
    }
    const yuvalar = [...this.#yuvalar];
    const bulunan = yuvalar.find(([, b]) => ayni(b, z)) ?? yuvalar.find(([, b]) => b.saglayici === z.saglayici);
    if (!bulunan) {
      const i = this.#sira.findIndex((s) => s.saglayici === z.saglayici);
      if (i >= 0) this.#sira.splice(i, 1);
      return null;
    }
    const [yuva] = bulunan;
    this.#yuvalar.delete(yuva);
    const yeni = this.#sira.shift() ?? null;
    if (yeni) this.#yuvalar.set(yuva, yeni);
    return { yuva, yeni };
  }
}

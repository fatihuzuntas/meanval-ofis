// Tavanlar (plan §9.3, §11.3): görev tavanı (maxTurns/maxBudgetUsd, model ailesine göre), ofis
// günlük Claude tavanı ve zaman aşımı bekçisi. Tavanı aşan koşu durdurulur (M3 kabul 8).
import type { KosuOlayi, KosuTanimi, OfisYaml } from '@ofis/contracts';

import { OnayZamani } from '../adapters/ortak/onayZamani.js';

export type Tavan = KosuTanimi['tavan'];

/** Yapılandırmada aile yoksa: kısa, temkinli tur sınırı; bütçe yalnız bilinen ailede. */
export const VARSAYILAN_MAX_TURNS = 40;
/** Adaptörün kendi zaman aşımına ek host payı: önce adaptör durdurur, takılırsa host öldürür. */
export const HOST_ZAMAN_ASIMI_PAYI_MS = 30_000;

/**
 * `kota.gorevTavani` anahtarı model ailesidir (haiku/sonnet/opus/fable …). Slug aileyi içeriyorsa
 * eşleşir (ör. `claude-sonnet-5-5` → sonnet); en uzun anahtar kazanır.
 */
export function gorevTavaniCoz(veri: OfisYaml | null, model: string, zamanAsimiDk: number): Tavan {
  const tablo = veri?.kota?.gorevTavani ?? {};
  const kucuk = model.toLowerCase();
  const aile = Object.keys(tablo)
    .filter((a) => kucuk.includes(a.toLowerCase()))
    .sort((a, b) => b.length - a.length)[0];
  const satir = aile === undefined ? undefined : tablo[aile];
  return {
    maxTurns: satir?.maxTurns ?? VARSAYILAN_MAX_TURNS,
    ...(satir === undefined ? {} : { maxBudgetUsd: satir.maxBudgetUsd }),
    zamanAsimiDk,
  };
}

/** Yerel gün başlangıcı (ms). */
export function gunBaslangici(simdi: number): number {
  const d = new Date(simdi);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Ofis günlük Claude tavanı aşıldı mı (API eşdeğeri tahmini; tavan yoksa hiç). */
export function gunlukTavanAsildi(veri: OfisYaml | null, harcanan: number): boolean {
  const tavan = veri?.kota?.claude?.gunlukTavanUsd;
  return tavan !== undefined && harcanan >= tavan;
}

/**
 * Koşu başına bekçi: `usage` olaylarındaki kümülatif tahmini maliyeti bütçeyle, toplam süreyi
 * zaman aşımıyla karşılaştırır. Aşımda `durdur` bir kez çağrılır.
 */
export class TavanBekcisi {
  #maliyet: number | null = null;
  #tokIn = 0;
  #tokOut = 0;
  #tokCache: number | null = null;
  #kullanimVar = false;
  #neden: 'tavanAsildi' | 'zamanAsimi' | null = null;
  readonly #zamanlayici: OnayZamani;

  constructor(
    private readonly tavan: Tavan,
    private readonly durdur: (neden: 'tavanAsildi' | 'zamanAsimi') => void,
    payMs = HOST_ZAMAN_ASIMI_PAYI_MS,
  ) {
    this.#zamanlayici = new OnayZamani(tavan.zamanAsimiDk * 60_000 + payMs, () => this.#tetikle('zamanAsimi'));
  }

  /** Sağlayıcı `usage`'ı kümülatif ya da artımlı verebilir; en büyük maliyet ve toplam token tutulur. */
  olay(o: KosuOlayi): void {
    if (o.type !== 'usage') return;
    this.#kullanimVar = true;
    this.#tokIn = Math.max(this.#tokIn, o.in);
    this.#tokOut = Math.max(this.#tokOut, o.out);
    if (o.cache !== undefined) this.#tokCache = Math.max(this.#tokCache ?? 0, o.cache);
    if (o.costUsd !== undefined) this.#maliyet = Math.max(this.#maliyet ?? 0, o.costUsd);
    const butce = this.tavan.maxBudgetUsd;
    if (butce !== undefined && this.#maliyet !== null && this.#maliyet > butce) this.#tetikle('tavanAsildi');
  }

  #tetikle(neden: 'tavanAsildi' | 'zamanAsimi'): void {
    if (this.#neden !== null) return;
    this.#neden = neden;
    this.durdur(neden);
  }

  get neden(): 'tavanAsildi' | 'zamanAsimi' | null {
    return this.#neden;
  }

  /** NULL = bilinmiyor (plan §10.3); sıfır uydurulmaz. */
  get kullanim(): { tokIn: number | null; tokOut: number | null; tokCache: number | null; maliyet: number | null } {
    return this.#kullanimVar
      ? { tokIn: this.#tokIn, tokOut: this.#tokOut, tokCache: this.#tokCache, maliyet: this.#maliyet }
      : { tokIn: null, tokOut: null, tokCache: null, maliyet: null };
  }

  onayBekle(id: string, bekliyor: boolean): void {
    this.#zamanlayici.bekle(id, bekliyor);
  }

  /** Canlı yönlendirme yeni talimattır: zaman aşımı sayacı baştan başlar. */
  sureyiYenile(): void {
    if (this.#neden === null) this.#zamanlayici.yenile();
  }

  kapat(): void {
    this.#zamanlayici.kapat();
  }
}

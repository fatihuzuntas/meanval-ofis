// Soket başına tek paylaşılan `olay.abone` akışını yerel abonelere çoklar;
// önbelleğin karşılamadığı daha eski imleç, 256 taşması veya modRev geçişinde mevcut akışı
// `olay.aboneIptal` ile kapatıp en küçük imleçten boşluksuz yeniler (v4 §28.4).
import type { KayitliOlay } from '@ofis/contracts';

export const MAKS_ONBELLEK = 256;

export type OlayDinleyici = (olay: KayitliOlay, modRev: number) => void;

export interface AboneYonetimi {
  aboneAc(afterEventId: number, nesil: number): void;
  aboneIptal(abonelikId: string): void;
}

interface OnbellekKaydi {
  olay: KayitliOlay;
  modRev: number;
}

interface Abonelik {
  sonId: number;
  cb: OlayDinleyici;
  aktif: boolean;
  /** Önbellek mikro-görevi bitmeden gelen canlı olayların sırayı bozmaması için tampon. */
  bekleyenCanli: OnbellekKaydi[] | null;
}

function guvenliCagir(fn: () => void): void {
  try {
    fn();
  } catch {
    // dinleyici hatası vekili bozmaz
  }
}

export class AbonelikCoklayici {
  readonly #abonelikler = new Set<Abonelik>();
  #abonelikId: string | null = null;
  #bekliyor = false;
  #nesil = 0;
  /**
   * Değişmez: geçerli paylaşılan akışta ve `#onbellekModRev`'de bu kimlikten büyük
   * görülmüş her olay `#onbellek` içindedir. `null` ise önbellek yeni aboneyi karşılayamaz.
   */
  #tamKapsamBaslangici: number | null = null;
  #onbellek: OnbellekKaydi[] = [];
  #onbellekModRev: number | null = null;

  /** Herhangi bir yanıtta veya olayda daha yeni `modRev` görülünce eski önbelleği geçersiz kılar. */
  modRevGoruldu(modRev: number): void {
    if (this.#onbellekModRev !== null && modRev > this.#onbellekModRev) {
      this.#onbellek = [];
      this.#tamKapsamBaslangici = null;
    }
    if (this.#onbellekModRev === null || modRev > this.#onbellekModRev) {
      this.#onbellekModRev = modRev;
    }
  }

  /**
   * Yeni yerel abone ekler. Önbellek `afterEventId`'yi karşılayabiliyorsa mikro-görevle oynatır;
   * karşılayamıyorsa mevcut paylaşılan akışı iptal edip en küçük imleçten yeniler.
   */
  ekle(afterEventId: number, cb: OlayDinleyici, bagliMi: boolean, yonetim: AboneYonetimi): () => void {
    const kayit: Abonelik = { sonId: afterEventId, cb, aktif: true, bekleyenCanli: null };
    this.#abonelikler.add(kayit);
    if (bagliMi) {
      const akisVar = this.#abonelikId !== null || this.#bekliyor;
      if (!akisVar) {
        this.#paylasilanAc(this.#enKucukImlec(), yonetim);
      } else if (this.#tamKapsamBaslangici !== null && afterEventId >= this.#tamKapsamBaslangici) {
        if (this.#onbellek.length > 0) {
          const kopya = [...this.#onbellek];
          const beklenenRev = this.#onbellekModRev;
          kayit.bekleyenCanli = [];
          queueMicrotask(() => {
            const canli = kayit.bekleyenCanli ?? [];
            kayit.bekleyenCanli = null;
            if (!kayit.aktif) return;
            if (beklenenRev === this.#onbellekModRev) {
              for (const oge of kopya) {
                if (!kayit.aktif || oge.olay.id <= kayit.sonId) continue;
                kayit.sonId = oge.olay.id;
                guvenliCagir(() => kayit.cb(oge.olay, oge.modRev));
              }
            }
            for (const oge of canli) {
              if (!kayit.aktif || oge.olay.id <= kayit.sonId) continue;
              if (this.#onbellekModRev !== null && oge.modRev < this.#onbellekModRev) continue;
              kayit.sonId = oge.olay.id;
              guvenliCagir(() => kayit.cb(oge.olay, oge.modRev));
            }
          });
        }
      } else {
        this.#paylasilanYenile(yonetim);
      }
    }
    return () => {
      kayit.aktif = false;
      kayit.bekleyenCanli = null;
      this.#abonelikler.delete(kayit);
    };
  }

  /** Bağlantı açılınca mevcut yerel abonelerin en küçük imlecinden tek paylaşılan akış açar. */
  baglandi(yonetim: AboneYonetimi): void {
    if (this.#abonelikler.size === 0) return;
    this.#paylasilanAc(this.#enKucukImlec(), yonetim);
  }

  abonelikKaydet(abonelikId: string, nesil: number, aboneIptal: (id: string) => void): void {
    if (nesil !== this.#nesil) {
      // Yenileme/kopuş sonrası gecikmiş yanıt: host'ta sızıntı bırakma.
      aboneIptal(abonelikId);
      return;
    }
    this.#bekliyor = false;
    this.#abonelikId = abonelikId;
  }

  abonelikBasarisiz(nesil: number): void {
    if (nesil !== this.#nesil) return;
    this.#bekliyor = false;
    this.#tamKapsamBaslangici = null;
  }

  /** Host olay çerçevesini yalnız etkin paylaşılan kimlikle eşleşiyorsa yerel abonelere dağıtır. */
  dagit(abonelikId: string, olay: KayitliOlay, modRev: number): void {
    if (this.#abonelikId === null || abonelikId !== this.#abonelikId) return;
    this.modRevGoruldu(modRev);
    if (this.#onbellekModRev === modRev) {
      if (this.#onbellek.length >= MAKS_ONBELLEK) {
        const atilan = this.#onbellek.shift();
        if (atilan !== undefined && this.#tamKapsamBaslangici !== null) {
          this.#tamKapsamBaslangici = Math.max(this.#tamKapsamBaslangici, atilan.olay.id);
        }
      }
      this.#onbellek.push({ olay, modRev });
    }
    for (const kayit of [...this.#abonelikler]) {
      if (!kayit.aktif) continue;
      if (kayit.bekleyenCanli !== null) {
        kayit.bekleyenCanli.push({ olay, modRev });
        continue;
      }
      if (olay.id <= kayit.sonId) continue;
      kayit.sonId = olay.id;
      guvenliCagir(() => kayit.cb(olay, modRev));
    }
  }

  baglantiKoptu(): void {
    this.#nesil++;
    this.#abonelikId = null;
    this.#bekliyor = false;
    this.#tamKapsamBaslangici = null;
    this.#onbellek = [];
    this.#onbellekModRev = null;
  }

  temizle(): void {
    this.#abonelikler.clear();
    this.baglantiKoptu();
  }

  #enKucukImlec(): number {
    let enKucuk = Number.MAX_SAFE_INTEGER;
    for (const kayit of this.#abonelikler) {
      if (kayit.sonId < enKucuk) enKucuk = kayit.sonId;
    }
    return enKucuk === Number.MAX_SAFE_INTEGER ? 0 : enKucuk;
  }

  #paylasilanYenile(yonetim: AboneYonetimi): void {
    const eskiId = this.#abonelikId;
    this.#abonelikId = null;
    if (eskiId !== null) yonetim.aboneIptal(eskiId);
    this.#paylasilanAc(this.#enKucukImlec(), yonetim);
  }

  #paylasilanAc(afterEventId: number, yonetim: AboneYonetimi): void {
    const nesil = ++this.#nesil;
    this.#bekliyor = true;
    this.#tamKapsamBaslangici = afterEventId;
    this.#onbellek = [];
    yonetim.aboneAc(afterEventId, nesil);
  }
}

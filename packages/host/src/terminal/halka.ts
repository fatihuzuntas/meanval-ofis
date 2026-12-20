// Terminal başına bellekte bayt halkası (S16 §7): varsayılan 2 MiB, her parça artan seq taşır.
// Diske, DB'ye veya loga yazılmaz; kapasite aşılırsa en eski parçalar düşer ve eksikGecmis işareti döner.

export const VARSAYILAN_HALKA_BAYT = 2 * 1024 * 1024;

export interface HalkaParcasi {
  readonly seq: number;
  readonly veri: Uint8Array;
}

export interface HalkaDilimi {
  readonly parcalar: readonly HalkaParcasi[];
  readonly eksikGecmis: boolean;
  readonly sonSeq: number;
}

/** Terminal çıktısı için sabit üst sınırlı RAM halka tamponu. */
export class TerminalHalkasi {
  readonly #kapasite: number;
  #kuyruk: HalkaParcasi[] = [];
  #bas = 0;
  #bayt = 0;
  #sonSeq = 0;
  /** Halka dışına düşen en yüksek sıra numarası (hiç taşmadıysa 0). */
  #dusenSonSeq = 0;
  /** Tek başına kapasiteyi aşıp başı kesilen son parçanın sıra numarası (yoksa 0). */
  #kesilenSeq = 0;

  constructor(kapasite: number = VARSAYILAN_HALKA_BAYT) {
    if (!Number.isInteger(kapasite) || kapasite <= 0) {
      throw new RangeError('Halka kapasitesi pozitif tam sayı olmalı');
    }
    this.#kapasite = kapasite;
  }

  get kapasite(): number {
    return this.#kapasite;
  }

  get bayt(): number {
    return this.#bayt;
  }

  get sonSeq(): number {
    return this.#sonSeq;
  }

  get parcaSayisi(): number {
    return this.#kuyruk.length - this.#bas;
  }

  /** Boş olmayan bayt dilimini kopyalayıp yeni seq ile halkaya ekler. Boşsa null döner. */
  ekle(veri: Uint8Array): HalkaParcasi | null {
    if (veri.byteLength === 0) return null;
    const seq = ++this.#sonSeq;
    if (veri.byteLength > this.#kapasite) {
      // Tek parça kapasiteyi aştı: eski parçalar ve bu parçanın başı kaybolur.
      if (this.#bas < this.#kuyruk.length) {
        const son = this.#kuyruk[this.#kuyruk.length - 1];
        if (son !== undefined) this.#dusenSonSeq = Math.max(this.#dusenSonSeq, son.seq);
      }
      this.#kuyruk = [];
      this.#bas = 0;
      this.#kesilenSeq = seq;
      const kuyrukDilimi = Buffer.from(veri.subarray(veri.byteLength - this.#kapasite));
      const parca: HalkaParcasi = { seq, veri: kuyrukDilimi };
      this.#kuyruk.push(parca);
      this.#bayt = kuyrukDilimi.byteLength;
      return parca;
    }

    const parca: HalkaParcasi = { seq, veri: Buffer.from(veri) };
    this.#kuyruk.push(parca);
    this.#bayt += parca.veri.byteLength;

    while (this.#bayt > this.#kapasite && this.#bas < this.#kuyruk.length) {
      const cikan = this.#kuyruk[this.#bas];
      if (cikan === undefined) break;
      this.#bas += 1;
      this.#bayt -= cikan.veri.byteLength;
      this.#dusenSonSeq = Math.max(this.#dusenSonSeq, cikan.seq);
    }
    if (this.#bas > 64 && this.#bas * 2 >= this.#kuyruk.length) {
      this.#kuyruk = this.#kuyruk.slice(this.#bas);
      this.#bas = 0;
    }
    return parca;
  }

  /** `sonSeq` değerinden sonraki parçaları sıralı döner; arada düşen varsa `eksikGecmis=true`. */
  sonrasi(sonSeq?: number): HalkaDilimi {
    const hedef = sonSeq === undefined ? 0 : Math.max(0, Math.floor(sonSeq));
    const eksikGecmis = hedef < this.#dusenSonSeq || (this.#kesilenSeq > 0 && hedef < this.#kesilenSeq);
    const ilk = this.#ilkBuyukIndeks(hedef);
    const parcalar = ilk < this.#kuyruk.length ? this.#kuyruk.slice(ilk) : [];
    return { parcalar, eksikGecmis, sonSeq: this.#sonSeq };
  }

  /** Bellekteki tüm parçaları boşaltır (oturum kapatıldığında). */
  temizle(): void {
    this.#kuyruk = [];
    this.#bas = 0;
    this.#bayt = 0;
    // Boşaltılan parçalar kayıp sayılır; sonraki sonrasi() eksikGecmis bildirir.
    this.#dusenSonSeq = this.#sonSeq;
  }

  #ilkBuyukIndeks(hedef: number): number {
    let sol = this.#bas;
    let sag = this.#kuyruk.length;
    while (sol < sag) {
      const orta = (sol + sag) >>> 1;
      const parca = this.#kuyruk[orta];
      if (parca !== undefined && parca.seq <= hedef) sol = orta + 1;
      else sag = orta;
    }
    return sol;
  }
}

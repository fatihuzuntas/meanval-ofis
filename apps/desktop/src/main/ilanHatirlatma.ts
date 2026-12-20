// İş ilanı hatırlatması: tarama vadesi gelince kullanıcı bilgisayar başındaysa içeriksiz bildirim.
// Electron'suz saf sınıf; main/index.ts periyodik `yokla()` çağırır, mod geçişi ve kopmada kapatır.

/** `ilan.durum` sonucundan yoklamanın ihtiyaç duyduğu kesit. */
export interface IlanDurumKesiti {
  vadesiGeldi: boolean;
  sonraki: string | null;
  suren: unknown | null;
}

export interface KapatilabilirBildirim {
  kapat: () => void;
}

export interface IlanHatirlatmaSecenekleri {
  bagli: () => boolean;
  durumSor: () => Promise<IlanDurumKesiti>;
  /** Kullanıcı etkin mi (boşta değil). */
  etkin: () => boolean;
  odakta: () => boolean;
  /** İçeriksiz bildirimi gösterir; dönen tutamaç kayıt modu/kopmada kapatılır. */
  goster: () => KapatilabilirBildirim | void;
}

export interface IlanHatirlatmaVekili {
  modGecisiDinle(fn: () => void): () => void;
  durumDinle(fn: (d: { durum: string }) => void): () => void;
}

export class IlanHatirlatma {
  readonly #s: IlanHatirlatmaSecenekleri;
  #sorgulaniyor = false;
  /** Son bildirilen `sonraki` değeri (null da bir değerdir). */
  #bildirilen: { sonraki: string | null } | null = null;
  /** Ekrandaki son bildirim; kayıt modu geçişi ya da kopmada kapatılır. */
  #acik: KapatilabilirBildirim | null = null;
  /** `kapat()` sırasında süren `durumSor` yanıtının geç bildirim açmasını önler. */
  #nesil = 0;

  constructor(sec: IlanHatirlatmaSecenekleri) {
    this.#s = sec;
  }

  #acikKapat(): void {
    const acik = this.#acik;
    this.#acik = null;
    if (acik === null) return;
    try {
      acik.kapat();
    } catch {
      // Kapanış hatası yok sayılır.
    }
  }

  /** Açık bildirimi kapatır ve süren yoklamayı geçersiz kılar (kayıt modu / kopma savunması). */
  kapat(): void {
    this.#nesil += 1;
    // Görülmeden kapatılan bildirim aynı vade için yeniden gösterilebilir.
    if (this.#acik !== null) this.#bildirilen = null;
    this.#acikKapat();
  }

  async yokla(): Promise<void> {
    if (this.#sorgulaniyor || !this.#s.bagli()) return;
    this.#sorgulaniyor = true;
    const nesil = this.#nesil;
    try {
      const d = await this.#s.durumSor();
      if (nesil !== this.#nesil || !this.#s.bagli()) return;
      if (!d.vadesiGeldi || d.suren) {
        this.#acikKapat();
        return;
      }
      if (!this.#s.etkin() || this.#s.odakta()) return;
      if (this.#bildirilen && this.#bildirilen.sonraki === d.sonraki) return;
      this.#bildirilen = { sonraki: d.sonraki };
      this.#acikKapat();
      this.#acik = this.#s.goster() ?? null;
    } catch {
      // Sessiz: ilan kapalı, kayıt modu ya da bağlantı kopması.
      this.#acikKapat();
    } finally {
      this.#sorgulaniyor = false;
    }
  }
}

/** Kayıt modu geçişi ve bağlantı kopmasında açık bildirimi kapatır; dönen fonksiyon dinleyicileri bırakır. */
export function ilanHatirlatmaBagla(
  hatirlatma: Pick<IlanHatirlatma, 'kapat'>,
  vekili: IlanHatirlatmaVekili,
): () => void {
  const birakMod = vekili.modGecisiDinle(() => hatirlatma.kapat());
  const birakDurum = vekili.durumDinle((d) => {
    if (d.durum !== 'bagli') hatirlatma.kapat();
  });
  return () => {
    birakDurum();
    birakMod();
    hatirlatma.kapat();
  };
}

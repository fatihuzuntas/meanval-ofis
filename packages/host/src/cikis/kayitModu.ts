// Kayıt modu host'ta tutulur; her geçiş revizyonu artırır (plan §8.5, v4 §28.4).
// Kayıt modu kaldırıldı (K1): host her zaman KAPALI açılır, kalıcı kayıttan yalnız revizyon
// ileri alınır; açma RPC'si yok. `ayarla` yalnız birim testlerinde redaksiyonu sınamak için kalır.
import { OpakAdlar, type OpakTur } from './opakAd.js';

export type TakmaAdlar = Readonly<Record<string, string>>;

/** Bir isteğin başladığı andaki mod durumu. */
export interface ModAnligi {
  readonly rev: number;
  readonly acik: boolean;
}

/** Modun kalıcı kaydı (ofis.db). `oku` kayıt yoksa null döner, okunamazsa fırlatır. */
export interface ModDeposu {
  oku(): ModAnligi | null;
  yaz(durum: ModAnligi): void;
}

export class SozlukYokHatasi extends Error {
  constructor() {
    super('Kayıt modu sözlüğü yüklenmedi');
    this.name = 'SozlukYokHatasi';
  }
}

export interface KayitModuSecenekleri {
  /** Sözlük kaynağı (config); verilmezse "yüklenmedi" sayılır, hata fırlatırsa çıkış fail-closed olur. */
  takmaAdlar?: () => TakmaAdlar;
  /** Yalnız birim testleri: depo kaydından bağımsız başlangıç modu (üretimde verilmez). */
  baslangicAcik?: boolean;
  depo?: ModDeposu;
}

export class KayitModu {
  #acik: boolean;
  #rev = 0;
  #takmaAdlar: (() => TakmaAdlar) | undefined;
  readonly #depo: ModDeposu | undefined;
  /** Bellekteki mod depoya yazılamadı; aynı istek tekrarlanınca ya da kapanışta yeniden yazılır. */
  #kaliciBekliyor = false;
  readonly #dinleyiciler = new Set<() => void>();
  /** Kayıt modunda hiç gösterilmeyen olay (ör. `ozel`/`finans` görevin satırları, v4 §26.2). */
  #olayGizli: ((olay: Readonly<Record<string, unknown>>) => boolean) | undefined;
  /** Sözlük kaynağı son okumada fırlattı; ilk başarılı okumada duraklayan abonelikler uyandırılır. */
  #sozlukBekleniyor = false;
  /** Serbest kimliklerin kararlı opak takma adları (host ömrü boyunca aynı). */
  readonly #opak = new OpakAdlar();

  constructor(secenekler: KayitModuSecenekleri = {}) {
    this.#takmaAdlar = secenekler.takmaAdlar;
    this.#depo = secenekler.depo;
    this.#acik = secenekler.baslangicAcik ?? false;
    if (this.#depo === undefined) return;
    try {
      const kayit = this.#depo.oku();
      // Kayıttaki mod yok sayılır (acik=1 olsa da kapalı); yeni host örneği revizyonu ileri alır.
      if (kayit !== null) this.#rev = kayit.rev + 1;
    } catch {
      // Okunamayan kayıt: kapalı ve revizyon 0 ile başlanır.
    }
    try {
      this.#depo.yaz(this.anlik());
    } catch {
      // Yazılamazsa bellekteki mod geçerli; kapatma ancak kalıcı yazımla mümkün olur.
      this.#kaliciBekliyor = true;
    }
  }

  get acik(): boolean {
    return this.#acik;
  }

  get rev(): number {
    return this.#rev;
  }

  anlik(): ModAnligi {
    return { rev: this.#rev, acik: this.#acik };
  }

  /**
   * Modu değiştirir; değiştiyse revizyon artar. Senkron: sonraki her çıkış yeni modu görür.
   * Açma önce bellekte uygulanır (kalıcı yazım başarısızsa da açık kalır ve hata fırlatılır);
   * kapatma önce kalıcı yazılır, yazılamazsa mod açık kalır ve hata fırlatılır. Aynı değer
   * yeniden istendiğinde bekleyen kalıcı yazım varsa önce o yapılır: kalıcı kayıt doğrulanmadan
   * başarı dönmez.
   */
  ayarla(acik: boolean): ModAnligi {
    if (acik === this.#acik) {
      if (this.#kaliciBekliyor) this.#kaliciYaz(this.anlik());
      return this.anlik();
    }
    const yeni: ModAnligi = { rev: this.#rev + 1, acik };
    if (acik) {
      this.#uygula(yeni);
      this.#haberVer();
      this.#kaliciYaz(yeni);
    } else {
      this.#kaliciYaz(yeni);
      this.#uygula(yeni);
      this.#haberVer();
    }
    return this.anlik();
  }

  /** Bekleyen kalıcı yazım var mı (disk hatası sonrası). */
  get kaliciBekliyor(): boolean {
    return this.#kaliciBekliyor;
  }

  /** Bekleyen kalıcı yazımı yeniden dener (kapanışta). Başarılıysa ya da bekleyen yoksa true. */
  kaliciYazimiDene(): boolean {
    if (!this.#kaliciBekliyor) return true;
    try {
      this.#kaliciYaz(this.anlik());
      return true;
    } catch {
      return false;
    }
  }

  /** Mod değişince ya da sözlük bağlanınca çağrılır (duraklatılmış abonelikler sürer). */
  degisince(fn: () => void): () => void {
    this.#dinleyiciler.add(fn);
    return () => this.#dinleyiciler.delete(fn);
  }

  /** Config yüklenince sözlük kaynağını bağlar. */
  sozlukBagla(kaynak: () => TakmaAdlar): void {
    this.#takmaAdlar = kaynak;
    this.#haberVer();
  }

  /** Görev hassasiyeti çözücüsünü bağlar (cikis/gorevGizliligi.ts). */
  gizlilikBagla(fn: (olay: Readonly<Record<string, unknown>>) => boolean): void {
    this.#olayGizli = fn;
  }

  /** Mod açıkken olay hiç gösterilmeyecek mi (çözücü hatası: gizli, fail-closed). */
  olayGizliMi(olay: Readonly<Record<string, unknown>>): boolean {
    if (!this.#acik || this.#olayGizli === undefined) return false;
    try {
      return this.#olayGizli(olay);
    } catch {
      return true;
    }
  }

  get sozlukVar(): boolean {
    return this.#takmaAdlar !== undefined;
  }

  /**
   * Sözlük yoksa `SozlukYokHatasi` fırlatır (çağıran fail-closed davranır). Kaynak fırlattıktan sonra
   * (ör. etkin yapılandırma yok) ilk başarılı okumada dinleyicilere haber verilir: sözlük yüzünden
   * duraklayan abonelikler kaldığı yerden sürer (kusur 31). Haber, çağıranın çıkışı bittikten sonra gider.
   */
  takmaAdlar(): TakmaAdlar {
    if (this.#takmaAdlar === undefined) throw new SozlukYokHatasi();
    let sozluk: TakmaAdlar;
    try {
      sozluk = this.#takmaAdlar();
    } catch (hata) {
      this.#sozlukBekleniyor = true;
      throw hata;
    }
    if (this.#sozlukBekleniyor) {
      this.#sozlukBekleniyor = false;
      queueMicrotask(() => this.#haberVer());
    }
    return sozluk;
  }

  /**
   * Kayıt modu görünümü için serbest kimliğin takma adı (W10a): sözlükte anahtar olan ham kalır
   * (çıkışta sunum çevirir), sözlük dışı `hesap-1` biçimine iner. Sözlük yoksa da opak (fail-closed).
   */
  opakAd(tur: OpakTur, gercek: string): string {
    let sozluk: TakmaAdlar | null;
    try {
      sozluk = this.takmaAdlar();
    } catch {
      sozluk = null;
    }
    return this.#opak.ad(tur, gercek, sozluk);
  }

  /** Sözlüğe bakmadan opak takma ad; sözlük eşleşmesini çağıran denetler (sahne sunumu). Aynı depo, aynı ad. */
  sozlukDisiAd(tur: OpakTur, gercek: string): string {
    return this.#opak.opak(tur, gercek);
  }

  /** Opak takma addan gerçek kimlik (ters eşleme); bilinmiyorsa undefined. */
  opakCoz(tur: OpakTur, takma: string): string | undefined {
    return this.#opak.coz(tur, takma);
  }

  #kaliciYaz(durum: ModAnligi): void {
    if (this.#depo === undefined) return;
    try {
      this.#depo.yaz(durum);
      this.#kaliciBekliyor = false;
    } catch (hata) {
      // Açık mod bellekte kalır; kayıt bir sonraki istekte ya da kapanışta yeniden yazılır.
      if (durum.acik) this.#kaliciBekliyor = true;
      throw hata;
    }
  }

  #haberVer(): void {
    for (const fn of [...this.#dinleyiciler]) {
      try {
        fn();
      } catch {
        // dinleyici hatası modu bozmaz
      }
    }
  }

  #uygula(durum: ModAnligi): void {
    this.#acik = durum.acik;
    this.#rev = durum.rev;
  }
}

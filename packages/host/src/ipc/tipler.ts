// IPC sunucusunun dışa açık tipleri ve işleyici hatası (sunucu.ts küçük kalsın diye ayrı).
import type { KayitliOlay, SonucSozlesmesi } from '@ofis/contracts';

export type Rol = 'ui' | 'kanca';

/** İşleyicinin fırlatıp istemciye kod+mesaj olarak iletilen hatası. */
export class IpcHatasi extends Error {
  readonly kod: string;
  constructor(kod: string, mesaj: string) {
    super(mesaj);
    this.kod = kod;
    this.name = 'IpcHatasi';
  }
}

export interface IstekBaglami {
  readonly rol: Rol;
  readonly baglantiNo: number;
  /** Kanca bağlantısında token'ın bağlı olduğu koşu; `ui` için null. */
  readonly runId: string | null;
  /**
   * Abonelik çerçevesini çıkış hattından geçirip aynı bağlantıya yazar. `suzulemedi` → çerçeve
   * fail-closed düşürüldü (abone imleci ilerletmemeli); `yazilamaz` → bağlantı kapanıyor.
   */
  olayGonder(abonelikId: string, olay: KayitliOlay): OlayGonderimi;
  /** Bağlantı kapanınca çağrılır (abonelik temizliği için). */
  kapaninca(fn: () => void): void;
  /** Bu isteğin yanıtı sokete yazıldıktan hemen sonra çağrılır. */
  yanittanSonra(fn: () => void): void;
  /**
   * Yanıt/olay dışı host çerçevesini (ör. `bildirim.mac`, v4 §27.0) bu bağlantıya yazar.
   * Çağıran şemayla doğrulanmış çerçeve verir; `olay` ayırıcısı kullanılamaz. Yazılamazsa false.
   */
  cerceveGonder(cerceve: { readonly tur: string }): boolean;
  /**
   * `cerceveGonder`'in geri basınç dönen kardeşi; `olay` ayırıcısı kullanılamaz.
   * Soket `write()` false dönerse `'bekle'` döner (çerçeve kuyruğa alındı; yeni yazım `bosalinca` bekler).
   */
  cerceveGonderBasincli?(cerceve: { readonly tur: string }): CerceveBasincSonucu;
  /** Soket yazım tamponu boşalınca (`drain`) bir kez çağrılır; dinleyiciyi söken işlev döner. */
  bosalinca?(fn: () => void): () => void;
}

/** Geri basınçlı itme çerçevesi sonucu (`bekle`: soket kuyruğu dolu, drain beklenmeli). */
export type CerceveBasincSonucu = 'gonderildi' | 'bekle' | 'yazilamaz';

/** `atlandi`: kayıt modunda hiç gösterilmeyen olay (imleç ilerler, çerçeve yazılmaz). */
export type OlayGonderimi = 'gonderildi' | 'atlandi' | 'suzulemedi' | 'yazilamaz';

export type Isleyici = (params: unknown, baglam: IstekBaglami) => unknown;

export interface MetotSecenekleri {
  /** Metodu çağırabilecek roller. Varsayılan yalnız `ui`. */
  roller?: readonly Rol[];
  /**
   * Sonuç sözleşmesi. Metodun `SONUC_SOZLESMELERI`'nde şeması varsa o kullanılır ve geçersiz
   * kılınamaz; yoksa zorunludur (doğrulanmamış sonuç sokete çıkmaz).
   */
  sonuc?: SonucSozlesmesi;
  /** Metot kayıt modunu değiştirir: yanıt zarfı işleyici SONRASI revizyonu taşır. */
  modGecisi?: boolean;
}


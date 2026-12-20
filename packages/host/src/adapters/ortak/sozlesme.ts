// Adaptör sözleşmesi (plan §6.1). Her sağlayıcı bu arayüzü uygular; host yalnız bunu bilir.
import type { HesapDurumu, KosuOlayi, KosuSonucu, KosuTanimi, SaglayiciId, TasiyiciYetenekleri } from '@ofis/contracts';

/** Çalışan koşunun tutamacı. */
export interface KosuTutamaci {
  /** Her koşu bir `KosuSonucu` ile çözülür; adaptör reddetmez (hata `durum: 'hata'` olur). */
  bitti: Promise<KosuSonucu>;
  /** Koşuyu ve tüm süreç ağacını durdurur; birden çok çağrı güvenlidir. */
  iptal(): Promise<void>;
  /** Git kapısı onayı beklerken sağlayıcı süreç zaman aşımı duraklar (W8b). */
  gitOnayiBekliyor?(bekliyor: boolean): void;
  /**
   * Sağlayıcının kendi dosya olayında bildirdiği değişen yollar (Codex `file_change`); host yerel
   * commit'i yalnız bunlarla sınırlar. Bildirmeyen taşıyıcıda tanımsızdır.
   */
  degisenYollar?(): readonly string[];
  /**
   * Süren koşuya ara mesaj gönderir; `'kapali'` girdi kapandığını (koşu bitiyor) bildirir.
   * Tanımsızsa taşıyıcı ara mesajı desteklemez.
   */
  mesajGonder?(metin: string): 'iletildi' | 'kapali';
  /**
   * Süren turu keser, `metin`i aynı canlı oturumun sıradaki turu yapar;
   * `false` yapılamadığını bildirir (çağıran kes + devam yoluna düşer).
   */
  yumusakKes?(metin: string): Promise<boolean>;
  /** Yumuşak kesme sürüyor (kesilen turun result'ı bekleniyor): yeni ara mesaj/yönlendirme şimdilik alınmaz. */
  mudahaleMesgul?(): boolean;
  /** `waiting_permission` olayına yanıt (koşu içi onayı olmayan sağlayıcılarda etkisizdir). */
  onayCoz(reqId: string, izin: boolean): void;
}

export interface Adaptor {
  readonly id: SaglayiciId;
  readonly yetenekler: TasiyiciYetenekleri;
  /** `yay` çıkışı redakte, seq/ts atanmış ve şema doğrulanmış olaylar alır. */
  baslat(t: KosuTanimi, yay: (o: KosuOlayi) => void): KosuTutamaci;
  /** Token harcamaz. */
  yokla(hesapId: string): Promise<HesapDurumu>;
}

// Yönetici (kök) komut onayı anahtarı: yalnız bu iş için Ed25519, çıkarılamaz; IndexedDB kv.yoneticiAnahtari.
// Eşleme anahtarından ayrıdır: yeniden eşlemede korunur, "Bu cihazı unut" ile silinir.
import { b64d, ed25519Imzala, parmakIzi, ucAnahtariUret, utf8, type UcAnahtari } from '@ofis/mobil-protokol';
import type { CepDepo } from './depo.js';

export class YoneticiAnahtariHatasi extends Error {
  constructor(readonly kod: 'desteklenmiyor' | 'anahtar_yok', mesaj: string) {
    super(mesaj);
    this.name = 'YoneticiAnahtariHatasi';
  }
}

export class YoneticiAnahtari {
  constructor(private readonly depo: CepDepo) {}

  varMi(): Promise<boolean> {
    return this.depo.yoneticiAnahtariAl().then((a) => a !== null);
  }

  /** Anahtar yoksa üretip yazar; varsa olduğu gibi döner (Mac'e kurulu anahtar değişmesin). */
  async hazirla(): Promise<UcAnahtari> {
    const mevcut = await this.depo.yoneticiAnahtariAl();
    if (mevcut !== null) return mevcut;
    let yeni: UcAnahtari;
    try {
      yeni = await ucAnahtariUret('Ed25519', false);
    } catch {
      // Sessiz düşüş yok: başka algoritmaya geçilmez.
      throw new YoneticiAnahtariHatasi('desteklenmiyor', 'Bu tarayıcı Ed25519 desteklemiyor; yönetici anahtarı üretilemedi');
    }
    await this.depo.yoneticiAnahtariYaz(yeni);
    return yeni;
  }

  /** Ham açık anahtar (32 bayt); anahtar yoksa null. */
  async acikHam(): Promise<Uint8Array | null> {
    const a = await this.depo.yoneticiAnahtariAl();
    return a === null ? null : b64d(a.acik);
  }

  /** Yerel anahtarın parmak izi (Mac'teki kurulum.parmakIzi ile aynı biçim); anahtar yoksa null. */
  async parmakIzi(): Promise<string | null> {
    const ham = await this.acikHam();
    return ham === null ? null : parmakIzi(ham);
  }

  /** Metni UTF-8 baytları üzerinden imzalar (64 bayt). Anahtar yoksa üretmez, hata verir. */
  async imzala(metin: string): Promise<Uint8Array> {
    const a = await this.depo.yoneticiAnahtariAl();
    if (a === null) throw new YoneticiAnahtariHatasi('anahtar_yok', 'Yönetici anahtarı yok');
    return ed25519Imzala(a.gizli, utf8(metin));
  }

  sil(): Promise<void> {
    return this.depo.yoneticiAnahtariSil();
  }
}

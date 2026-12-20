// Yönetici komutu kararı ve anahtar gönderimi. Onay: yerel yeniden doğrulama → istek denetimi →
// özetler ekrandaki komut/cwd metninden burada hesaplanır (host'tan özet alınmaz) → imza → yonetici.karar.
import { b64e, kimlikUret, yoneticiOnayMetni, type TelYuk, type YoneticiIstegi } from '@ofis/mobil-protokol';
import type { CepDepo } from './depo.js';
import { pinDogrula, webauthnDogrula, type PinSonucu, type WebAuthnOrtami } from './kilit.js';
import { gecersizlikNedeni, type GecersizlikNedeni } from './yonetici.js';
import { YoneticiAnahtari } from './yoneticiAnahtari.js';

export type YoneticiGonderBagimliliklari = {
  depo: CepDepo;
  saat: () => number;
  /** Giden kutusu göndericisi (yukGonderici.ts); işlem kimliğini döner. */
  gonder: (yuk: TelYuk) => Promise<string>;
  anahtar?: YoneticiAnahtari | undefined;
};

/** Kilidin kipine göre: PIN kipinde `pin`, WebAuthn kipinde `webauthn` gerekir. */
export type YenidenDogrulama = { pin?: string | undefined; webauthn?: WebAuthnOrtami | undefined };

export { gecersizlikNedeni, type GecersizlikNedeni };

export type OnaySonucu =
  | { sonuc: 'gonderildi'; islemId: string }
  /** Uygulama kilidi kurulu değil: yeniden doğrulama yapılamaz, onay verilmez. */
  | { sonuc: 'kilit_yok' }
  | { sonuc: 'dogrulanamadi'; pin?: Exclude<PinSonucu, { sonuc: 'acik' }> }
  | { sonuc: 'gecersiz'; neden: GecersizlikNedeni }
  | { sonuc: 'anahtar_yok' };

export class YoneticiGonderici {
  readonly anahtar: YoneticiAnahtari;

  constructor(private readonly d: YoneticiGonderBagimliliklari) {
    this.anahtar = d.anahtar ?? new YoneticiAnahtari(d.depo);
  }

  /** İmzalı onay; `istek` ekranda dondurulmuş haldir. Herhangi bir adım başarısızsa hiçbir şey gönderilmez. */
  async onayla(istek: YoneticiIstegi, dogrulama: YenidenDogrulama): Promise<OnaySonucu> {
    const engel = await this.yenidenDogrula(dogrulama);
    if (engel !== null) return engel;
    // Süre (≤150 sn ileri dahil) doğrulamadan sonra, imzadan hemen önce denetlenir: PIN/Face ID beklerken dolmuş olabilir.
    const neden = gecersizlikNedeni(istek, this.d.saat());
    if (neden !== null) return { sonuc: 'gecersiz', neden };
    if (!(await this.anahtar.varMi())) return { sonuc: 'anahtar_yok' };
    const metin = await yoneticiOnayMetni({
      makineId: istek.makineId,
      istekId: istek.istekId,
      nonce: istek.nonce,
      bitisMs: istek.bitis,
      sureSn: istek.sureSn,
      cwd: istek.cwd,
      komut: istek.komut,
    });
    const imza = b64e(await this.anahtar.imzala(metin));
    const islemId = await this.d.gonder({ tur: 'yonetici.karar', islemId: kimlikUret(), istekId: istek.istekId, karar: 'onayla', imza });
    return { sonuc: 'gonderildi', islemId };
  }

  /** İmzasız ret; yeniden doğrulama gerekmez (bitmiş/geçersiz kartta da kullanılabilir). */
  reddet(istek: Pick<YoneticiIstegi, 'istekId'>): Promise<string> {
    return this.d.gonder({ tur: 'yonetici.karar', islemId: kimlikUret(), istekId: istek.istekId, karar: 'reddet' });
  }

  /** Anahtar yoksa üretir, açık anahtarı Mac'e kurulum için yollar. */
  async anahtarGonder(): Promise<string> {
    const a = await this.anahtar.hazirla();
    return this.d.gonder({ tur: 'yonetici.anahtar', islemId: kimlikUret(), acik: a.acik });
  }

  private async yenidenDogrula(g: YenidenDogrulama): Promise<OnaySonucu | null> {
    const k = await this.d.depo.kilitAl();
    // kilit.ts doğrulayıcıları kurulu olmayan kipte "açık" der; burada eksik kayıt kilit yok sayılır.
    if (k.yontem === 'webauthn' && k.kimlikId !== undefined) {
      if (g.webauthn === undefined) return { sonuc: 'dogrulanamadi' };
      return (await webauthnDogrula(this.d.depo, g.webauthn)) ? null : { sonuc: 'dogrulanamadi' };
    }
    if (k.yontem === 'pin' && k.pinTuz !== undefined && k.pinOzet !== undefined) {
      if (g.pin === undefined) return { sonuc: 'dogrulanamadi' };
      const p = await pinDogrula(this.d.depo, g.pin, this.d.saat());
      return p.sonuc === 'acik' ? null : { sonuc: 'dogrulanamadi', pin: p };
    }
    return { sonuc: 'kilit_yok' };
  }
}

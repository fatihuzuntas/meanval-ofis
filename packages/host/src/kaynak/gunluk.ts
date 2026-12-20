// Bellek içi kaynak olay günlüğü: en çok 500 kayıt ve son 2 saatlik pencere (diske/DB'ye yazmaz).
// Kişisel veri, termId, dosya yolu ya da metin tutmaz; yalnız zaman, tür ve kısa sayısal ayrıntı.
import type { KaynakGunlukKaydi, KaynakGunlukTuru } from '@ofis/contracts';

export const GUNLUK_AZAMI_KAYIT = 500;
export const GUNLUK_OMUR_MS = 2 * 60 * 60 * 1000;

interface IcKayit {
  readonly ts: number;
  readonly kayit: KaynakGunlukKaydi;
}

export class KaynakGunlugu {
  readonly #azamiKayit: number;
  readonly #omurMs: number;
  readonly #kayitlar: IcKayit[] = [];

  constructor(sec: { azamiKayit?: number; omurMs?: number } = {}) {
    this.#azamiKayit = sec.azamiKayit ?? GUNLUK_AZAMI_KAYIT;
    this.#omurMs = sec.omurMs ?? GUNLUK_OMUR_MS;
  }

  ekle(tur: KaynakGunlukTuru, simdi: number, ayrinti?: string): void {
    this.#budama(simdi);
    const temiz = ayrinti === undefined ? undefined : ayrinti.slice(0, 200);
    this.#kayitlar.push({
      ts: simdi,
      kayit: {
        zaman: new Date(simdi).toISOString(),
        tur,
        ...(temiz === undefined ? {} : { ayrinti: temiz }),
      },
    });
    if (this.#kayitlar.length > this.#azamiKayit) {
      this.#kayitlar.splice(0, this.#kayitlar.length - this.#azamiKayit);
    }
  }

  kayitlar(simdi: number): KaynakGunlukKaydi[] {
    this.#budama(simdi);
    return this.#kayitlar.map((k) => k.kayit);
  }

  get uzunluk(): number {
    return this.#kayitlar.length;
  }

  #budama(simdi: number): void {
    const esik = simdi - this.#omurMs;
    let silinecek = 0;
    while (silinecek < this.#kayitlar.length && (this.#kayitlar[silinecek]?.ts ?? 0) < esik) {
      silinecek += 1;
    }
    if (silinecek > 0) this.#kayitlar.splice(0, silinecek);
  }
}

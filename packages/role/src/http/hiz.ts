// Bellek içi token kovası hız sınırı (IP ya da cihaz başına; IP loglanmaz, yalnız bellekte anahtar).
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

export class HizSiniri {
  readonly #kapasite: number;
  readonly #dakikada: number;
  readonly #kovalar = new Map<string, { jeton: number; son: number }>();

  constructor(dakikada: number) {
    this.#kapasite = dakikada;
    this.#dakikada = dakikada;
  }

  /** Bir jeton harcar; kova boşsa false. */
  izinVer(anahtar: string, simdi: number): boolean {
    const kova = this.#kovalar.get(anahtar) ?? { jeton: this.#kapasite, son: simdi };
    const gecen = Math.max(0, simdi - kova.son);
    kova.jeton = Math.min(this.#kapasite, kova.jeton + (gecen * this.#dakikada) / 60_000);
    kova.son = simdi;
    if (kova.jeton < 1) {
      this.#kovalar.set(anahtar, kova);
      return false;
    }
    kova.jeton -= 1;
    this.#kovalar.set(anahtar, kova);
    return true;
  }

  /** Dolmuş kovaları atar (bellek sınırı). */
  temizle(simdi: number): void {
    for (const [anahtar, kova] of this.#kovalar) {
      if (simdi - kova.son > 60_000) this.#kovalar.delete(anahtar);
    }
  }
}

/**
 * Hız sınırı anahtarı olan istemci adresi. `vekilSayisi` (ROLE_GUVENILIR_VEKIL) önündeki güvenilir vekil
 * sayısıdır: her vekil X-Forwarded-For'a bir öğe ekler, istemci sağdan `vekilSayisi`. öğedir. 0 ya da
 * başlık eksik/geçersizse soket adresi kullanılır (istemcinin yazdığı soldaki öğelere güvenilmez).
 */
export function istemciAdresi(req: IncomingMessage, vekilSayisi: number): string {
  const soket = req.socket.remoteAddress ?? '?';
  if (vekilSayisi <= 0) return soket;
  const ham = req.headers['x-forwarded-for'];
  const metin = Array.isArray(ham) ? ham.join(',') : (ham ?? '');
  const ogeler = metin.split(',').map((p) => p.trim()).filter((p) => p.length > 0);
  const aday = ogeler[ogeler.length - vekilSayisi];
  return aday !== undefined && isIP(aday) !== 0 ? aday : soket;
}

// Web Push gönderimi (RFC 8030 + RFC 8292 VAPID): gövde Mac'te RFC 8291 ile şifrelenmiştir, röle açamaz.
import {
  b64d,
  vapidBasligi,
  vapidImzaAnahtari,
  vapidJwt,
  vapidSonGecerlilik,
  type KriptoAnahtari,
} from '@ofis/mobil-protokol';
import type { VapidAyari } from '../ayar.js';

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array }) => Promise<{
  status: number;
}>;

export type GonderimSonucu = 'gonderildi' | 'gecersiz_uc' | 'yeniden_dene' | 'birak';

export type GonderilecekOge = {
  govde: string;
  ttlSn: number;
  aciliyet: 'normal' | 'high';
  konu: string | null;
};

function loopbackMu(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

/** Endpoint kökü izin listesinde mi? (`*.alan` joker; geliştirmede loopback http serbest.) */
export function pushUcIzinliMi(endpoint: string, kokler: readonly string[], gelistirme: boolean): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.username !== '' || u.password !== '') return false;
  if (u.protocol === 'http:') return gelistirme && loopbackMu(u.hostname);
  if (u.protocol !== 'https:') return false;
  if (gelistirme && loopbackMu(u.hostname)) return true;
  return kokler.some((kok) => {
    if (kok.startsWith('*.')) return u.hostname.endsWith(kok.slice(1)) && u.port === '';
    return u.origin === kok;
  });
}

export class PushGonderici {
  readonly #vapid: VapidAyari;
  readonly #fetchFn: FetchFn;
  #anahtar: Promise<KriptoAnahtari> | null = null;
  /** Köken başına JWT önbelleği (exp'in yarısına kadar kullanılır). */
  readonly #jwtler = new Map<string, { jwt: string; tazeBitis: number }>();

  constructor(vapid: VapidAyari, fetchFn: FetchFn) {
    this.#vapid = vapid;
    this.#fetchFn = fetchFn;
  }

  async #jwt(aud: string, simdi: number): Promise<string> {
    const onbellek = this.#jwtler.get(aud);
    if (onbellek !== undefined && onbellek.tazeBitis > simdi) return onbellek.jwt;
    this.#anahtar ??= vapidImzaAnahtari({ acik: this.#vapid.acik, gizliD: this.#vapid.gizliD });
    const exp = vapidSonGecerlilik(simdi);
    const jwt = await vapidJwt({ aud, sub: this.#vapid.konu, exp, gizliAnahtar: await this.#anahtar });
    this.#jwtler.set(aud, { jwt, tazeBitis: simdi + 6 * 3_600_000 });
    return jwt;
  }

  /** Tek öğeyi gönderir ve sonucu sınıflar. */
  async gonder(endpoint: string, oge: GonderilecekOge, simdi: number): Promise<GonderimSonucu> {
    const aud = new URL(endpoint).origin;
    const basliklar: Record<string, string> = {
      TTL: String(oge.ttlSn),
      Urgency: oge.aciliyet,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: vapidBasligi(await this.#jwt(aud, simdi), this.#vapid.acik),
    };
    if (oge.konu !== null) basliklar.Topic = oge.konu;
    let durum: number;
    try {
      const yanit = await this.#fetchFn(endpoint, { method: 'POST', headers: basliklar, body: b64d(oge.govde) });
      durum = yanit.status;
    } catch {
      return 'yeniden_dene';
    }
    if (durum === 201 || durum === 202 || durum === 200) return 'gonderildi';
    if (durum === 404 || durum === 410) return 'gecersiz_uc';
    if (durum === 429 || durum >= 500) return 'yeniden_dene';
    return 'birak';
  }
}

/** Varsayılan fetch sarmalı (yanıt gövdesi okunmaz, yalnız durum). */
export const yerelFetch: FetchFn = async (url, init) => {
  const yanit = await fetch(url, { method: init.method, headers: init.headers, body: init.body });
  await yanit.body?.cancel();
  return { status: yanit.status };
};

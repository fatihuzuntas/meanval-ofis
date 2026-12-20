// Yedek mini pencerenin eylem yakalama kaydı — Electron'suz saf mantık (S11 açık 2).
// Düğmeler `ofis-eylem://aldim/<anahtar>` bağlantısıdır. Birincil yol `will-navigate`; bu özel şemada
// tetiklenmezse yedek yol mini oturumdaki `protocol.handle` (aynı kayıt). İki yol da aynı `isle`'yi çağırır;
// yanıt yönetici tarafında tek-yazan olduğundan çift tetikleme zararsızdır.
import type { MacEylem } from '@ofis/contracts';
import { EYLEM_SEMASI, eylemUrlCoz, type MiniOlaylar } from './bildirimMantik.js';

const ANAHTAR = /^[A-Za-z0-9-]{8,64}$/;

/** `ofis-eylem://aldim/<anahtar>` → eylem + anahtar. Başka her biçim (sorgu, ek yol, kimlik bilgisi) null. */
export function eylemIstegiCoz(url: string): { eylem: MacEylem; anahtar: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== EYLEM_SEMASI || u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '') return null;
  const m = /^\/([^/]+)$/.exec(u.pathname);
  const anahtar = m?.[1];
  if (anahtar === undefined || !ANAHTAR.test(anahtar)) return null;
  const eylem = eylemUrlCoz(`${EYLEM_SEMASI}//${u.hostname}`);
  return eylem === null ? null : { eylem, anahtar };
}

export class MiniEylemKaydi {
  readonly #pencereler = new Map<string, MiniOlaylar>();

  kaydet(anahtar: string, olaylar: MiniOlaylar): void {
    this.#pencereler.set(anahtar, olaylar);
  }

  birak(anahtar: string): void {
    this.#pencereler.delete(anahtar);
  }

  get adet(): number {
    return this.#pencereler.size;
  }

  /** Yakalanan URL'yi işler; true → tanınan, kayıtlı pencerenin geçerli eylemi. */
  isle(url: string): boolean {
    const istek = eylemIstegiCoz(url);
    if (istek === null) return false;
    const olaylar = this.#pencereler.get(istek.anahtar);
    if (olaylar === undefined) return false;
    olaylar.eylem(istek.eylem);
    return true;
  }
}

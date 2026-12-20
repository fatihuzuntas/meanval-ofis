// Renderer'dan gelen köprü çağrılarının saf doğrulaması (plan §3.6, §8.4).
// Renderer yalnız metod ADI ve params gönderir; yol/komut göndermez.
import { MetodSemasi, type Metod } from '@ofis/contracts';
import type { KopruHatasi } from '../ortak/kopru.js';
import { MAKS_SATIR_BAYT } from './cerceve.js';

/**
 * Renderer'ın doğrudan çağıramayacağı metotlar: `olay.abone` / `olay.aboneIptal` yalnız `abone`
 * köprüsünden, `kanca.*` yalnız kanca rolüne ait, `bildirim.abone` / `bildirim.macSonuc`
 * yalnız main'in Mac bildirim kanalına aittir (v4 §27.0); `gorev.uzaktanAdres` yalnız `uzaktanAc` köprüsünden;
 * `terminal.izle` yalnız main'in terminal kanalı bağlanınca kendisi çağırır.
 */
export const YALNIZ_MAIN_METOTLARI: ReadonlySet<string> = new Set([
  'olay.abone',
  'olay.aboneIptal',
  'kanca.onayIste',
  'kanca.terminalOlay',
  'kanca.kalkanSor',
  'bildirim.abone',
  'bildirim.macSonuc',
  'gorev.uzaktanAdres',
  'terminal.izle',
]);

export function terminalMetoduMu(method: Metod): boolean {
  return method.startsWith('terminal.');
}

export type KopruDogrulamasi = { ok: true; method: Metod; params: unknown } | { ok: false; hata: KopruHatasi };

function parametreBoyutu(params: unknown): number | null {
  try {
    const metin = JSON.stringify(params === undefined ? {} : params);
    return metin === undefined ? null : Buffer.byteLength(metin);
  } catch {
    return null;
  }
}

export function kopruCagrisiDogrula(method: unknown, params: unknown): KopruDogrulamasi {
  const ad = MetodSemasi.safeParse(method);
  if (!ad.success) return { ok: false, hata: { kod: 'bilinmeyen_metod', mesaj: 'Bilinmeyen metot' } };
  if (YALNIZ_MAIN_METOTLARI.has(ad.data) || ad.data.startsWith('kanca.')) {
    return { ok: false, hata: { kod: 'yetkisiz', mesaj: 'Bu metot renderer’dan çağrılamaz' } };
  }
  const boyut = parametreBoyutu(params);
  if (boyut === null) return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Parametreler JSON değil' } };
  // Zarf (v, id, method) için pay bırakılır.
  if (boyut > MAKS_SATIR_BAYT - 512) return { ok: false, hata: { kod: 'asiri_buyuk', mesaj: 'İstek 1 MB sınırını aşıyor' } };
  return { ok: true, method: ad.data, params: params === undefined ? {} : params };
}

export type AboneDogrulamasi = { ok: true; yerelId: string; afterEventId: number } | { ok: false; hata: KopruHatasi };

export function aboneIstegiDogrula(yerelId: unknown, afterEventId: unknown): AboneDogrulamasi {
  if (typeof yerelId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(yerelId)) {
    return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Abonelik kimliği geçersiz' } };
  }
  if (typeof afterEventId !== 'number' || !Number.isSafeInteger(afterEventId) || afterEventId < 0) {
    return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'afterEventId geçersiz' } };
  }
  return { ok: true, yerelId, afterEventId };
}

/** İzin verilen renderer kaynağı: üretimde tek dosya URL'si, geliştirmede Vite kökeni. */
export type IzinliKaynak = { tur: 'dosya'; url: string } | { tur: 'koken'; koken: string };

/** Çağıran çerçevenin kaynağını doğrular (plan §8.4 "Preload, çağıran çerçevenin kaynağını doğrular"). */
export function gondericiIzinliMi(url: string | undefined | null, izinli: IzinliKaynak): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  let ayrik: URL;
  try {
    ayrik = new URL(url);
  } catch {
    return false;
  }
  if (izinli.tur === 'dosya') {
    const beklenen = new URL(izinli.url);
    return ayrik.protocol === 'file:' && ayrik.pathname === beklenen.pathname && ayrik.host === beklenen.host;
  }
  return ayrik.origin === new URL(izinli.koken).origin;
}

/** Geliştirme sunucusu URL'si yalnız yerel http olabilir. */
export function gelistirmeKokeniGecerli(url: string): boolean {
  try {
    const ayrik = new URL(url);
    return ayrik.protocol === 'http:' && (ayrik.hostname === '127.0.0.1' || ayrik.hostname === 'localhost');
  } catch {
    return false;
  }
}

/** `sha256-<base64>` biçimi; başka bir şey CSP'ye girmez. */
export function betikOzetiGecerli(ozet: string): boolean {
  return /^sha256-[A-Za-z0-9+/]{43}=$/.test(ozet);
}

const GOOGLE_GIRIS_ONEKI = 'https://accounts.google.com/';
export type GoogleUrlDogrulamasi = { ok: true; url: string } | { ok: false; hata: KopruHatasi };

/** İzinli liste: yalnız `https://accounts.google.com/` önekli Google OAuth adresi sistem tarayıcısında açılabilir. */
export function googleGirisUrlDogrula(url: unknown): GoogleUrlDogrulamasi {
  const red = (): GoogleUrlDogrulamasi => ({
    ok: false,
    hata: { kod: 'url_reddedildi', mesaj: 'Yalnız https://accounts.google.com/ adresine izin verilir' },
  });
  if (typeof url !== 'string' || url.length === 0 || url.length > 4096 || /\s/.test(url)) return red();
  if (!url.startsWith(GOOGLE_GIRIS_ONEKI)) return red();
  let ayrik: URL;
  try {
    ayrik = new URL(url);
  } catch {
    return red();
  }
  if (
    ayrik.protocol !== 'https:'
    || ayrik.hostname !== 'accounts.google.com'
    || ayrik.port !== ''
    || ayrik.username !== ''
    || ayrik.password !== ''
    || !ayrik.href.startsWith(GOOGLE_GIRIS_ONEKI)
  ) {
    return red();
  }
  return { ok: true, url: ayrik.href };
}

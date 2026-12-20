// Preload'ın saf ön denetimleri. Asıl doğrulama main'de (`kopruDogrulama.ts`); burada yalnız
// biçim ve çerçeve kaynağı süzülür. Bağımlılık yok (sandbox preload'ı tek dosya).
import type { PencereTuru, TerminalPenceresiEylemi } from '../ortak/kopru.js';

const METOD_BICIMI = /^[a-z][A-Za-z]{0,40}\.[a-z][A-Za-z]{0,40}$/;
const GOOGLE_GIRIS_ONEKI = 'https://accounts.google.com/';

export const PRELOAD_KAYNAK_ONEKI = '--ofis-izinli-kaynak=';
/** Main ayrık terminal penceresine `--ofis-pencere=terminal` geçirir; yoksa ana pencere. */
export const PENCERE_TURU_ONEKI = '--ofis-pencere=';

const TERMINAL_KIMLIGI_BICIMI = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TERMINAL_PENCERESI_EYLEMLERI: ReadonlySet<unknown> = new Set(['ayir', 'birlestir', 'goster']);

/** Pencerenin rolü argv'den okunur; bilinmeyen ya da eksik değer `ana`dır. */
export function pencereTuruOku(argv: readonly string[]): PencereTuru {
  const arg = argv.find((a) => a.startsWith(PENCERE_TURU_ONEKI));
  return arg?.slice(PENCERE_TURU_ONEKI.length) === 'terminal' ? 'terminal' : 'ana';
}

/** Yalnız biçim süzgeci (uuid); main sözleşme şemasıyla yeniden doğrular. */
export function terminalKimligiGecerli(deger: unknown): deger is string {
  return typeof deger === 'string' && TERMINAL_KIMLIGI_BICIMI.test(deger);
}

export function terminalPenceresiEylemiMi(deger: unknown): deger is TerminalPenceresiEylemi {
  return TERMINAL_PENCERESI_EYLEMLERI.has(deger);
}

export function metodAdiGecerli(method: unknown): method is string {
  return typeof method === 'string' && METOD_BICIMI.test(method);
}

/** Yalnız `https://accounts.google.com/` önekli Google OAuth URL'sine izin verir. */
export function googleGirisUrlIzinliMi(url: unknown): url is string {
  if (typeof url !== 'string' || url.length === 0 || url.length > 4096 || /\s/.test(url)) return false;
  if (!url.startsWith(GOOGLE_GIRIS_ONEKI)) return false;
  try {
    const ayrik = new URL(url);
    return (
      ayrik.protocol === 'https:'
      && ayrik.hostname === 'accounts.google.com'
      && ayrik.port === ''
      && ayrik.username === ''
      && ayrik.password === ''
      && ayrik.href.startsWith(GOOGLE_GIRIS_ONEKI)
    );
  } catch {
    return false;
  }
}

export function afterEventIdGecerli(deger: unknown): deger is number {
  return typeof deger === 'number' && Number.isSafeInteger(deger) && deger >= 0;
}

export function modRevGecerli(deger: unknown): deger is number {
  return typeof deger === 'number' && Number.isSafeInteger(deger) && deger >= 0;
}

export function geriCagirmaMi(deger: unknown): deger is (...argumanlar: unknown[]) => void {
  return typeof deger === 'function';
}

/** Preload'ın ürettiği yerel abonelik kimliği; main aynı biçimi bekler. */
export function yerelKimlikUretici(onEk: string): () => string {
  let sayac = 0;
  return () => `${onEk}${++sayac}`;
}

export interface PreloadCerceveKontrolu {
  anaCerceve: boolean;
  url: string;
  argv?: readonly string[];
}

/**
 * Preload savunma katmanı (plan §8.4): yalnız ana çerçeve ve izinli kaynak `window.ofis` alır.
 * Main `--ofis-izinli-kaynak=dosya:<fileUrl>` veya `koken:<http://127.0.0.1|localhost:...>` geçirir.
 */
export function preloadCerceveIzinliMi({ anaCerceve, url, argv }: PreloadCerceveKontrolu): boolean {
  if (!anaCerceve || url.length === 0) return false;
  let ayrik: URL;
  try {
    ayrik = new URL(url);
  } catch {
    return false;
  }
  const arg = argv?.find((a) => a.startsWith(PRELOAD_KAYNAK_ONEKI));
  if (arg === undefined) {
    return ayrik.protocol === 'file:' && ayrik.host === '' && ayrik.pathname.endsWith('/dist/renderer/index.html');
  }
  const deger = arg.slice(PRELOAD_KAYNAK_ONEKI.length);
  if (deger.startsWith('dosya:')) {
    try {
      const beklenen = new URL(deger.slice('dosya:'.length));
      return (
        beklenen.protocol === 'file:' &&
        beklenen.host === '' &&
        ayrik.protocol === 'file:' &&
        ayrik.host === '' &&
        ayrik.pathname === beklenen.pathname
      );
    } catch {
      return false;
    }
  }
  if (deger.startsWith('koken:')) {
    try {
      const beklenen = new URL(deger.slice('koken:'.length));
      const yerelHttp =
        beklenen.protocol === 'http:' && (beklenen.hostname === '127.0.0.1' || beklenen.hostname === 'localhost');
      return yerelHttp && ayrik.origin === beklenen.origin;
    } catch {
      return false;
    }
  }
  return false;
}

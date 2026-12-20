// Claude in Chrome yardımcıları: çalışan ayarı, güvenli olay özeti, sonuç metni/adresi/görüntüsü.
import {
  adresSadelestir, redact, TARAYICI_GORUNTU_MIMELERI, tarayiciKisaAd, tarayiciOzetiKur,
  type KosuTanimi, type OfisYaml,
} from '@ofis/contracts';
import { dizi, metin, nesne } from './alanlar.js';
import type { ClaudeAracGozlemi } from './olay.js';

export type TarayiciGoruntuMime = (typeof TARAYICI_GORUNTU_MIMELERI)[number];

export interface ClaudeTarayiciAyari {
  tarayici: 'serbest' | 'onayli';
  chromeCihazi: string;
}

export interface TarayiciGoruntusu {
  mime: TarayiciGoruntuMime;
  b64: string;
}

export const TARAYICI_BAGLI_DEGIL_METNI = 'Tarayıcı bağlı değil: Chrome eklentisinde bu hesapla oturum açık mı?';

const SONUC_METIN_SINIRI = 64 * 1024;
const EYLEM_SINIRI = 40;
const BAGLI_DEGIL_DESENI = /isn't connected yet|not connected|no browsers? (are )?connected/i;
const IZINLI_MIMELER: ReadonlySet<string> = new Set(TARAYICI_GORUNTU_MIMELERI);

function izinliMimeMi(deger: string): deger is TarayiciGoruntuMime {
  return IZINLI_MIMELER.has(deger);
}

function kirp64Kib(deger: string): string {
  let s = deger.slice(0, SONUC_METIN_SINIRI);
  while (Buffer.byteLength(s, 'utf8') > SONUC_METIN_SINIRI) {
    const fazla = Buffer.byteLength(s, 'utf8') - SONUC_METIN_SINIRI;
    s = s.slice(0, Math.max(0, s.length - Math.ceil(fazla / 2)));
  }
  return s;
}

/**
 * Çalışanın (ya da proje sorumlusunun) Chrome tarayıcı ayarı; yalnız hesabında `chromeCihazi` olan
 * Claude çalışanında ve `tarayici !== 'kapali'` ise döner. Yazılmamışsa varsayılan `'serbest'`.
 */
export function claudeTarayiciAyari(veri: OfisYaml | null, calisanId: string): ClaudeTarayiciAyari | undefined {
  if (veri === null) return undefined;
  const projeler = veri.projeler ?? {};
  const ayar = veri.calisanlar?.find(c => c.id === calisanId) ??
    (calisanId !== 'constructor' && calisanId !== '__proto__' && Object.hasOwn(projeler, calisanId)
      ? projeler[calisanId]?.sorumlu : undefined);
  if (ayar === undefined || ayar.saglayici !== 'claude' || ayar.tarayici === 'kapali') return undefined;
  const hesap = veri.hesaplar?.find(h => h.id === ayar.hesap && h.saglayici === 'claude');
  const chromeCihazi = metin(hesap?.chromeCihazi);
  if (chromeCihazi === undefined) return undefined;
  return { tarayici: ayar.tarayici ?? 'serbest', chromeCihazi };
}

/**
 * Sabit profil ile güncel onaylı YAML'ın sıkısı: güncelde kapalıysa ya da cihaz değiştiyse/kalktıysa tarayıcı yok,
 * ikisinden biri onaylıysa onaylı. Sıkılaştırma süren ve devam koşusuna işler; gevşetme yeni profil ister.
 */
export function tarayiciKesisimi(
  sabit: { tarayici?: 'serbest' | 'onayli' | undefined; chromeCihazi?: string | undefined },
  guncel: ClaudeTarayiciAyari | undefined,
): ClaudeTarayiciAyari | undefined {
  if (sabit.tarayici === undefined || sabit.chromeCihazi === undefined || guncel === undefined) return undefined;
  if (guncel.chromeCihazi !== sabit.chromeCihazi) return undefined;
  const onayli = sabit.tarayici === 'onayli' || guncel.tarayici === 'onayli';
  return { tarayici: onayli ? 'onayli' : 'serbest', chromeCihazi: sabit.chromeCihazi };
}

/** Çalışan ayarının tarayıcı alanlarını güncel YAML'la sıkılaştırır (alan yoksa olduğu gibi). */
export function tarayiciSinirla<T extends { tarayici?: 'serbest' | 'onayli'; chromeCihazi?: string }>(
  calisan: T, guncel: ClaudeTarayiciAyari | undefined,
): T {
  if (calisan.tarayici === undefined && calisan.chromeCihazi === undefined) return calisan;
  const kesisim = tarayiciKesisimi(calisan, guncel);
  const kalan: T = { ...calisan };
  delete kalan.tarayici;
  delete kalan.chromeCihazi;
  return kesisim === undefined ? kalan : { ...kalan, ...kesisim };
}

/** Tarayıcı aracının başlangıç özeti: kısa ad (+ computer action) ve yalnız navigate URL'si; metin/form/kod girmez. */
export function tarayiciOlayOzeti(ad: string, girdi: Record<string, unknown> | undefined): string {
  const kisa = tarayiciKisaAd(ad);
  const alt = kisa === 'computer' ? metin(girdi?.action)?.trim() : undefined;
  const eylem = alt ? `${kisa} ${redact(alt).slice(0, EYLEM_SINIRI)}` : kisa;
  const hamUrl = kisa === 'navigate' ? metin(girdi?.url) : undefined;
  const adres = hamUrl === undefined ? null : adresSadelestir(hamUrl);
  return tarayiciOzetiKur(eylem, adres === null ? null : redact(adres));
}

/** `tool_result` içeriğindeki metin bloklarını birleştirir (en çok 64 KiB). */
export function tarayiciSonucMetni(blok: Record<string, unknown>): string {
  if (typeof blok.content === 'string') return kirp64Kib(blok.content);
  if (!Array.isArray(blok.content)) return '';
  const parcalar: string[] = [];
  let bayt = 0;
  for (const ham of blok.content) {
    const oge = nesne(ham);
    if (oge?.type !== 'text' || typeof oge.text !== 'string') continue;
    const ek = parcalar.length === 0 ? oge.text : `\n${oge.text}`;
    const ekBayt = Buffer.byteLength(ek, 'utf8');
    if (bayt + ekBayt >= SONUC_METIN_SINIRI) {
      parcalar.push(ek);
      return kirp64Kib(parcalar.join(''));
    }
    parcalar.push(ek);
    bayt += ekBayt;
  }
  return parcalar.join('');
}

// Sekme bağlamı bloğu yalnız bu araçların sonucunda güvenilir; diğerlerinin metni sayfa denetimindedir.
const GUVENILIR_BAGLAM = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'computer', 'form_input']);

function sadeAdres(ham: string | undefined): string | null {
  const sade = ham === undefined ? null : adresSadelestir(ham);
  return sade === null ? null : redact(sade);
}

/**
 * Sonuç metninden son sekme/sayfa adresi: güvenilir araçta son "Tab Context:" bloğu, navigate'te baştaki
 * "Navigated to", get_page_text'te başlık bölümündeki URL. Sayfa metnindeki benzer satırlar yok sayılır.
 */
export function tarayiciSonAdres(icerik: string, kisaAd: string): string | null {
  if (GUVENILIR_BAGLAM.has(kisaAd)) {
    const bas = icerik.lastIndexOf('Tab Context:');
    const blok = bas === -1 ? '' : icerik.slice(bas);
    const tab = /Executed on tabId:\s*(\d+)/.exec(blok)?.[1];
    if (tab !== undefined) {
      const satir = new RegExp(`^\\s*(?:[•*-]\\s*)?tabId\\s+${tab}\\b[^\\n]*\\("?(https?:\\/\\/[^"\\s)]+)"?\\)[ \\t]*$`, 'm');
      const sade = sadeAdres(satir.exec(blok)?.[1]);
      if (sade !== null) return sade;
    }
  }
  if (kisaAd === 'navigate') return sadeAdres(/^\s*Navigated to\s+(https?:\/\/[^\s"'<>]+)/.exec(icerik)?.[1]);
  if (kisaAd === 'get_page_text') {
    const ayrac = icerik.indexOf('\n---\n');
    const baslik = ayrac === -1 ? icerik.slice(0, 1000) : icerik.slice(0, ayrac);
    return sadeAdres(/^URL:\s*(https?:\/\/[^\s"'<>]+)/m.exec(baslik)?.[1]);
  }
  return null;
}

/** `tool_result` içeriğindeki ilk görsel bloğundan izinli MIME ve base64 verisini ayıklar. */
export function tarayiciGoruntusu(blok: Record<string, unknown>): TarayiciGoruntusu | undefined {
  for (const ham of dizi(blok.content)) {
    const oge = nesne(ham);
    if (oge?.type !== 'image') continue;
    const kaynak = nesne(oge.source);
    const mime = kaynak !== undefined
      ? (kaynak.type === 'base64' ? metin(kaynak.media_type) : undefined)
      : metin(oge.mimeType);
    const b64 = kaynak !== undefined
      ? (kaynak.type === 'base64' ? metin(kaynak.data) : undefined)
      : metin(oge.data);
    if (mime === undefined || !izinliMimeMi(mime) || b64 === undefined) return undefined;
    return { mime, b64 };
  }
  return undefined;
}

/** Tarayıcı eklentisinin bağlı olmadığını bildiren sonuç metni mi. */
export function tarayiciBagliDegilMi(icerik: string): boolean {
  return BAGLI_DEGIL_DESENI.test(icerik);
}

export interface TarayiciGozlemSecenekleri {
  tarayiciSonucu?: ((
    t: KosuTanimi, ad: string, girdi: Record<string, unknown> | undefined, metin: string, hata: boolean,
  ) => void) | undefined;
  tarayiciGoruntu?: ((t: KosuTanimi, g: { mime: string; b64: string }) => void) | undefined;
}

/** Tarayıcı aracı sonucunun gözlemcisi (metin ve ekran görüntüsü); alıcı yoksa undefined. Alıcı hatası koşuyu düşürmez. */
export function tarayiciGozlemcisi(
  t: KosuTanimi, sec: TarayiciGozlemSecenekleri, reddedilenler: ReadonlyMap<string, string>,
): ClaudeAracGozlemi | undefined {
  if (sec.tarayiciSonucu === undefined && sec.tarayiciGoruntu === undefined) return undefined;
  return (arac, blok) => {
    if (sec.tarayiciSonucu !== undefined) {
      const araId = metin(blok.tool_use_id);
      const sonucHata = blok.is_error === true || (araId !== undefined && reddedilenler.has(araId));
      try {
        sec.tarayiciSonucu(t, arac.ad, arac.girdi, tarayiciSonucMetni(blok), sonucHata);
      } catch {
        // Alıcı hatası koşuyu düşürmez.
      }
    }
    if (sec.tarayiciGoruntu !== undefined) {
      const goruntu = tarayiciGoruntusu(blok);
      if (goruntu !== undefined) {
        try {
          sec.tarayiciGoruntu(t, goruntu);
        } catch {
          // Alıcı hatası koşuyu düşürmez.
        }
      }
    }
  };
}

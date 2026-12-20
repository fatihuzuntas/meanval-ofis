// Host'un tek fetch sarmalayıcısı (plan §27.0, §28.2).
// İzinli hedef listesi, sır-hedef eşleşmesi, loopback sır yasağı ve redaksiyon burada zorlanır.
import { lookup } from 'node:dns/promises';
import { request as httpsIstek } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { redact } from '@ofis/contracts';
import { loopbackMi } from './loopback.js';

export { loopbackMi };

export const VARSAYILAN_TELEGRAM_URL = 'https://api.telegram.org';
export const TELEGRAM_HEDEF_ID = 'telegram';

// Başlık adı bu desenlerden birini içeriyorsa değer sır sayılır (sabit liste yetmez: X-Access-Token vb.).
const HASSAS_BASLIK_DESENI = /auth|token|secret|key|cookie|passw|credential|session|signature|bearer|jwt/i;

/** Başlık değeri sır taşıyan bir başlığa mı ait. */
export function hassasBaslikMi(ad: string): boolean {
  return HASSAS_BASLIK_DESENI.test(ad);
}

const BOT_YOL_DESENI = /(\/bot)([^/?#\s]+)/gi;

export interface AgHedefi {
  /** Hedef kimliği (örn. 'telegram', 'showcase', 'coolify:meanval'). */
  id: string;
  /** İzinli temel URL (origin + isteğe bağlı yol öneki). */
  temelUrl: string;
  /** Yalnız testte yerel sahte sunucuyu adlandırılmış hedef kaydetmek için. */
  testLoopbackIzni?: boolean;
}

export interface FetchSarmalSecenekleri {
  /** Yapılandırmadan gelen izinli hedefler. */
  hedefler?: readonly AgHedefi[];
  /** 'telegram' hedefi verilmediyse api.telegram.org otomatik eklensin mi (varsayılan: true). */
  varsayilanTelegram?: boolean;
  /** Showcase kökü URL'si (yapılandırmadan). */
  showcaseUrl?: string;
  /** Coolify panelleri (yapılandırmadan). */
  coolifyPanelleri?: ReadonlyArray<{ id: string; url: string }>;
  /** Loopback'e sırsız isteklere izin ver (varsayılan: true). */
  loopbackIzinli?: boolean;
  /**
   * Test veya özel taşıyıcı için fetch fonksiyonu. Verilirse sır taşıyan isteklerde adres
   * doğrulanır ama bağlantı sabitlenemez (taşıyıcı çağıranın sorumluluğunda).
   */
  fetchFn?: typeof globalThis.fetch;
  /** Ana makine adını IP adreslerine çözer (varsayılan: dns.lookup, tüm adresler). Testte enjekte edilir. */
  cozumleFn?: (hostAdi: string) => Promise<readonly string[]>;
  /** Varsayılan istek zaman aşımı (ms). */
  varsayilanZamanAsimiMs?: number;
}

export interface AgIstekSecenekleri {
  yontem?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  basliklar?: Record<string, string>;
  /** Yalnız `sirHedefi` için gönderilecek sır başlıkları (loopback'e yasak). */
  sirBasliklari?: Record<string, string>;
  /** URL yolunda/sorgusunda yer alan sırlar (örn. Telegram bot token'ı). */
  urlSirlari?: readonly string[];
  /** Sır taşıyan istekte zorunlu hedef kimliği (örn. 'telegram'). */
  sirHedefi?: string;
  govde?: string | Uint8Array;
  /** DNS sonrasında ve taşıyıcı çağrısından hemen önce denetlenir. */
  gonderimGecerliMi?: () => boolean;
  sinyal?: AbortSignal;
  zamanAsimiMs?: number;
}

export class AgHatasi extends Error {
  constructor(
    readonly kod:
      | 'GECERSIZ_URL'
      | 'IZINSIZ_HEDEF'
      | 'LOOPBACK_SIR_YASAK'
      | 'SIR_HEDEF_UYUMSUZ'
      | 'GONDERIM_GECERSIZ'
      | 'ISTEK_HATASI',
    mesaj: string,
  ) {
    super(mesaj);
    this.name = 'AgHatasi';
  }
}

interface KayitliHedef {
  id: string;
  url: URL;
  yolOneki: string;
  loopback: boolean;
  testLoopbackIzni: boolean;
}

/** Ağ hata mesajlarından bot token'ını (/bot<TOKEN>/) ve kayıtlı sırları temizler. */
export function agMetniGizle(metin: string, ekSirlar?: Iterable<string>): string {
  const botMaskeli = metin.replace(BOT_YOL_DESENI, '$1[GİZLİ:telegram]');
  return redact(botMaskeli, ekSirlar ? { kayitliSirlar: ekSirlar } : undefined);
}

function yolOnekiNormalize(yol: string): string {
  if (yol === '' || yol === '/') return '/';
  return yol.endsWith('/') ? yol.slice(0, -1) : yol;
}

function hedefEslesirMi(istekUrl: URL, hedef: KayitliHedef): boolean {
  if (istekUrl.origin !== hedef.url.origin) return false;
  if (hedef.yolOneki === '/') return true;
  return istekUrl.pathname === hedef.yolOneki || istekUrl.pathname.startsWith(`${hedef.yolOneki}/`);
}

function urlCoz(ham: string, sirlar: readonly string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(ham);
  } catch {
    throw new AgHatasi('GECERSIZ_URL', agMetniGizle(`Geçersiz URL: ${ham}`, sirlar));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AgHatasi('IZINSIZ_HEDEF', `İzinsiz protokol: ${parsed.protocol}`);
  }
  if (parsed.protocol === 'http:' && !loopbackMi(parsed.hostname)) {
    throw new AgHatasi('IZINSIZ_HEDEF', `Şifresiz http yalnız loopback için izinli: ${parsed.origin}`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new AgHatasi('SIR_HEDEF_UYUMSUZ', 'URL içinde kullanıcı bilgisi yasaktır');
  }
  return parsed;
}

function sirTopla(url: URL, sec: AgIstekSecenekleri): { sirlar: string[]; sirTasiyor: boolean } {
  const sirlar: string[] = [];
  let sirTasiyor = false;

  if (sec.sirBasliklari) {
    for (const deger of Object.values(sec.sirBasliklari)) {
      sirTasiyor = true;
      if (deger.length > 0) sirlar.push(deger);
    }
  }
  if (sec.urlSirlari) {
    for (const deger of sec.urlSirlari) {
      sirTasiyor = true;
      if (deger.length > 0) sirlar.push(deger);
    }
  }
  if (sec.basliklar) {
    for (const [ad, deger] of Object.entries(sec.basliklar)) {
      if (hassasBaslikMi(ad)) {
        sirTasiyor = true;
        if (deger.length > 0) sirlar.push(deger);
      }
    }
  }
  BOT_YOL_DESENI.lastIndex = 0;
  const botEslesme = BOT_YOL_DESENI.exec(url.pathname);
  if (botEslesme?.[2]) {
    sirTasiyor = true;
    sirlar.push(botEslesme[2]);
  }
  return { sirlar, sirTasiyor };
}

export interface SabitBaglantiGirdisi {
  url: URL;
  adres: string;
  yontem: string;
  basliklar: Headers;
  govde?: string | Uint8Array;
  /** DNS sonrasında ve taşıyıcı çağrısından hemen önce denetlenir. */
  gonderimGecerliMi?: () => boolean;
  sinyal?: AbortSignal;
  /** Yalnız test: ek güvenilen CA (kendinden imzalı yerel sertifika). */
  ca?: string;
}

const GOVDESIZ_DURUMLAR = new Set([101, 204, 205, 304]);

/** https isteğini yalnız verilen adrese bağlayarak yapar; SNI/sertifika yine URL adına göre doğrulanır. */
export function sabitAdresleIstekYap(g: SabitBaglantiGirdisi): Promise<Response> {
  return new Promise((coz, reddet) => {
    if (g.url.protocol !== 'https:') {
      reddet(new Error('Sabit bağlantı yalnız https için'));
      return;
    }
    const aile = isIP(g.adres) === 6 ? 6 : 4;
    const basliklar: Record<string, string> = {};
    g.basliklar.forEach((deger, ad) => { basliklar[ad] = deger; });
    const istek = httpsIstek(g.url, {
      method: g.yontem,
      headers: basliklar,
      ...(g.sinyal !== undefined ? { signal: g.sinyal } : {}),
      ...(g.ca !== undefined ? { ca: g.ca } : {}),
      lookup: (_ad, secenek, geri) => {
        if (typeof secenek === 'object' && secenek.all === true) geri(null, [{ address: g.adres, family: aile }]);
        else (geri as (h: Error | null, a: string, f: number) => void)(null, g.adres, aile);
      },
    }, yanit => {
      const durum = yanit.statusCode ?? 0;
      if (durum >= 300 && durum < 400) {
        yanit.destroy();
        reddet(new Error(`Yönlendirme reddedildi (HTTP ${durum})`));
        return;
      }
      const basliklarSon = new Headers();
      for (const [ad, deger] of Object.entries(yanit.headers)) {
        if (Array.isArray(deger)) for (const d of deger) basliklarSon.append(ad, d);
        else if (deger !== undefined) basliklarSon.set(ad, deger);
      }
      const govde = GOVDESIZ_DURUMLAR.has(durum) ? null : (Readable.toWeb(yanit) as ReadableStream<Uint8Array>);
      coz(new Response(govde, { status: durum, ...(yanit.statusMessage ? { statusText: yanit.statusMessage } : {}), headers: basliklarSon }));
    });
    istek.once('error', reddet);
    if (g.govde !== undefined) istek.write(g.govde);
    istek.end();
  });
}

export class FetchSarmal {
  readonly #hedefler = new Map<string, KayitliHedef>();
  readonly #loopbackIzinli: boolean;
  readonly #fetchFn: typeof globalThis.fetch;
  readonly #ozelTasiyici: boolean;
  readonly #cozumleFn: ((hostAdi: string) => Promise<readonly string[]>) | undefined;
  readonly #varsayilanZamanAsimiMs: number | undefined;

  constructor(sec: FetchSarmalSecenekleri = {}) {
    this.#loopbackIzinli = sec.loopbackIzinli ?? true;
    this.#fetchFn = sec.fetchFn ?? globalThis.fetch;
    this.#ozelTasiyici = sec.fetchFn !== undefined;
    // Özel taşıyıcı (test/enjekte) varken DNS yalnız açıkça verilen çözümleyiciyle denetlenir (ağ yok).
    this.#cozumleFn = sec.cozumleFn
      ?? (sec.fetchFn === undefined ? async ad => (await lookup(ad, { all: true, verbatim: true })).map(k => k.address) : undefined);
    this.#varsayilanZamanAsimiMs = sec.varsayilanZamanAsimiMs;

    const hamHedefler: AgHedefi[] = [...(sec.hedefler ?? [])];
    const telegramVar = hamHedefler.some(h => h.id === TELEGRAM_HEDEF_ID);
    if ((sec.varsayilanTelegram ?? true) && !telegramVar) {
      hamHedefler.push({ id: TELEGRAM_HEDEF_ID, temelUrl: VARSAYILAN_TELEGRAM_URL });
    }
    if (sec.showcaseUrl !== undefined) {
      hamHedefler.push({ id: 'showcase', temelUrl: sec.showcaseUrl });
    }
    for (const panel of sec.coolifyPanelleri ?? []) {
      hamHedefler.push({ id: `coolify:${panel.id}`, temelUrl: panel.url });
    }
    for (const h of hamHedefler) {
      const u = urlCoz(h.temelUrl, []);
      this.#hedefler.set(h.id, {
        id: h.id,
        url: u,
        yolOneki: yolOnekiNormalize(u.pathname),
        loopback: loopbackMi(u.hostname),
        testLoopbackIzni: h.testLoopbackIzni === true,
      });
    }
  }

  /** Kayıtlı bir hedefin temel URL'sini (sondaki '/' olmadan) döndürür. */
  hedefTemelUrl(hedefId: string): string {
    const hedef = this.#hedefler.get(hedefId);
    if (!hedef) {
      throw new AgHatasi('IZINSIZ_HEDEF', `Kayıtlı hedef bulunamadı: ${hedefId}`);
    }
    return hedef.yolOneki === '/' ? hedef.url.origin : `${hedef.url.origin}${hedef.yolOneki}`;
  }

  /** İzinli hedeflere güvenli fetch çağrısı yapar; tüm hata mesajlarını redakte eder. */
  async cagir(girdiUrl: string, sec: AgIstekSecenekleri = {}): Promise<Response> {
    const onSirlar = [
      ...Object.values(sec.sirBasliklari ?? {}),
      ...(sec.urlSirlari ?? []),
    ];
    const url = urlCoz(girdiUrl, onSirlar);
    const { sirlar, sirTasiyor } = sirTopla(url, sec);
    const istekLoopback = loopbackMi(url.hostname);

    this.#hedefVeSirDenetle(url, istekLoopback, sirTasiyor, sec.sirHedefi, sirlar);
    const sabitAdres = await this.#sirAdresiniDogrula(url, sec.sirHedefi, sirlar);

    const basliklar = new Headers();
    for (const [ad, deger] of Object.entries(sec.basliklar ?? {})) {
      basliklar.set(ad, deger);
    }
    for (const [ad, deger] of Object.entries(sec.sirBasliklari ?? {})) {
      basliklar.set(ad, deger);
    }

    const sinyal = this.#sinyalBirlestir(sec.sinyal, sec.zamanAsimiMs ?? this.#varsayilanZamanAsimiMs);
    const init: RequestInit = {
      method: sec.yontem ?? 'GET',
      headers: basliklar,
      redirect: 'error',
      ...(sec.govde !== undefined ? { body: sec.govde } : {}),
      ...(sinyal !== undefined ? { signal: sinyal } : {}),
    };

    if (sec.gonderimGecerliMi?.() === false) {
      throw new AgHatasi('GONDERIM_GECERSIZ', 'Gönderim için onaylı yapılandırma değişti');
    }
    try {
      if (sabitAdres !== undefined && !this.#ozelTasiyici) {
        return await sabitAdresleIstekYap({
          url, adres: sabitAdres, yontem: init.method ?? 'GET', basliklar,
          ...(sec.govde !== undefined ? { govde: sec.govde } : {}),
          ...(sinyal !== undefined ? { sinyal } : {}),
        });
      }
      return await this.#fetchFn(url.toString(), init);
    } catch (hata) {
      if (sec.sinyal?.aborted) throw hata;
      const hamMesaj = hata instanceof Error ? hata.message : String(hata);
      throw new AgHatasi('ISTEK_HATASI', agMetniGizle(`Ağ isteği başarısız (${url.origin}): ${hamMesaj}`, sirlar));
    }
  }

  /**
   * Sır taşıyan istekte ana makine adının GERÇEK adreslerini denetler: adlardan biri loopback'e
   * çözülüyorsa sır gitmez. Doğrulanan ilk adresi döndürür (bağlantı buna sabitlenir).
   */
  async #sirAdresiniDogrula(url: URL, sirHedefi: string | undefined, sirlar: readonly string[]): Promise<string | undefined> {
    if (sirHedefi === undefined) return undefined;
    if (this.#hedefler.get(sirHedefi)?.testLoopbackIzni === true) return undefined;
    const ad = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    if (isIP(ad) !== 0) return ad; // IP değişmezi: loopbackMi zaten denetledi
    const cozumle = this.#cozumleFn;
    if (cozumle === undefined) return undefined;
    let adresler: readonly string[];
    try {
      adresler = await cozumle(ad);
    } catch (hata) {
      const hamMesaj = hata instanceof Error ? hata.message : String(hata);
      throw new AgHatasi('ISTEK_HATASI', agMetniGizle(`Ad çözülemedi (${url.origin}): ${hamMesaj}`, sirlar));
    }
    const ilk = adresler[0];
    if (ilk === undefined) throw new AgHatasi('ISTEK_HATASI', `Ad çözülemedi (${url.origin}): adres yok`);
    if (adresler.some(adres => loopbackMi(adres))) {
      throw new AgHatasi('LOOPBACK_SIR_YASAK', 'Sır taşıyan istek loopback adresine çözülen adı kullanamaz');
    }
    return ilk;
  }

  #hedefVeSirDenetle(
    url: URL,
    istekLoopback: boolean,
    sirTasiyor: boolean,
    sirHedefi: string | undefined,
    sirlar: readonly string[],
  ): void {
    if (sirHedefi !== undefined) {
      const kayitli = this.#hedefler.get(sirHedefi);
      if (!kayitli) {
        throw new AgHatasi('IZINSIZ_HEDEF', `Tanımsız sır hedefi: ${sirHedefi}`);
      }
      // Hem kayıtlı hedef hem fiili istek adresi: hedef kimliğinden bağımsız loopback yasağı.
      if ((kayitli.loopback || istekLoopback) && !kayitli.testLoopbackIzni) {
        throw new AgHatasi('LOOPBACK_SIR_YASAK', 'Loopback hedefine sır gönderilemez');
      }
      if (!hedefEslesirMi(url, kayitli)) {
        throw new AgHatasi(
          'SIR_HEDEF_UYUMSUZ',
          agMetniGizle(`Sır yalnızca tanımlı hedefine (${sirHedefi}) gönderilebilir: ${url.origin}`, sirlar),
        );
      }
      return;
    }

    if (sirTasiyor) {
      if (istekLoopback) {
        throw new AgHatasi('LOOPBACK_SIR_YASAK', 'Loopback hedefine sır gönderilemez');
      }
      throw new AgHatasi('SIR_HEDEF_UYUMSUZ', 'Sır taşıyan istekte sirHedefi belirtilmelidir');
    }

    if (istekLoopback) {
      if (!this.#loopbackIzinli) {
        throw new AgHatasi('IZINSIZ_HEDEF', `Loopback isteği kapalı: ${url.origin}`);
      }
      return;
    }

    for (const hedef of this.#hedefler.values()) {
      if (hedefEslesirMi(url, hedef)) return;
    }
    throw new AgHatasi('IZINSIZ_HEDEF', `İzinli hedef listesinde değil: ${url.origin}`);
  }

  #sinyalBirlestir(sinyal: AbortSignal | undefined, zamanAsimiMs: number | undefined): AbortSignal | undefined {
    const zamanSinyali = zamanAsimiMs !== undefined ? AbortSignal.timeout(zamanAsimiMs) : undefined;
    if (sinyal && zamanSinyali) return AbortSignal.any([sinyal, zamanSinyali]);
    return sinyal ?? zamanSinyali;
  }
}

export function fetchSarmalOlustur(sec: FetchSarmalSecenekleri = {}): FetchSarmal {
  return new FetchSarmal(sec);
}

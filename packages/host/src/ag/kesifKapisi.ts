// Keşif ağ kapısı: yalnız izinli köklere (RDAP, TCMB kur bülteni) sırsız https GET (sabit başlık, çerez yok, gövdesiz istek).
// Her adımda ad çözülür, özel adres reddedilir ve bağlantı doğrulanan adrese sabitlenir (rebinding'e
// karşı); yönlendirme elle ve en çok iki adım izlenir. Hata mesajı yalnız origin taşır.
import { lookup } from 'node:dns/promises';
import { request as httpsIstek } from 'node:https';
import { isIP } from 'node:net';
import type { KesifAgHataKodu } from '@ofis/contracts';
import { ozelAdresMi } from './ozelAdres.js';

export const KESIF_BASLIKLARI: Readonly<Record<string, string>> = {
  accept: 'application/rdap+json, application/json',
  'user-agent': 'meanval-ofis-kesif',
};
const YONLENDIRME_DURUMLARI = new Set([301, 302, 303, 307, 308]);

export class KesifAgHatasi extends Error {
  constructor(readonly kod: KesifAgHataKodu, mesaj: string, readonly bekleSn?: number) {
    super(mesaj);
    this.name = 'KesifAgHatasi';
  }
}

export interface KesifTasiyiciGirdisi {
  url: URL;
  /** Doğrulanmış adres; bağlantı buna sabitlenir, SNI ve sertifika URL adına göre doğrulanır. */
  adres: string;
  basliklar: Readonly<Record<string, string>>;
  sinyal: AbortSignal;
  azamiBayt: number;
}

export interface KesifTasiyiciYaniti {
  durum: number;
  konum: string | null;
  retryAfter: string | null;
  govde: Uint8Array;
}

export type KesifTasiyici = (g: KesifTasiyiciGirdisi) => Promise<KesifTasiyiciYaniti>;

const tekBaslik = (deger: string | string[] | undefined): string | null =>
  typeof deger === 'string' ? deger : (deger?.[0] ?? null);

/** https GET'i yalnız verilen adrese bağlayarak yapar; 3xx izlenmez, `Location` döner. Gövde 200'de okunur. */
export function kesifIstegiYap(g: KesifTasiyiciGirdisi & { ca?: string }): Promise<KesifTasiyiciYaniti> {
  return new Promise((coz, reddet) => {
    if (g.url.protocol !== 'https:') {
      reddet(new KesifAgHatasi('izinsiz_hedef', 'Keşif isteği yalnız https'));
      return;
    }
    const aile = isIP(g.adres) === 6 ? 6 : 4;
    const istek = httpsIstek(g.url, {
      method: 'GET', headers: { ...g.basliklar }, signal: g.sinyal, agent: false,
      ...(g.ca !== undefined ? { ca: g.ca } : {}),
      lookup: (_ad, secenek, geri) => {
        if (typeof secenek === 'object' && secenek.all === true) geri(null, [{ address: g.adres, family: aile }]);
        else (geri as (h: Error | null, a: string, f: number) => void)(null, g.adres, aile);
      },
    }, (yanit) => {
      const durum = yanit.statusCode ?? 0;
      const ust = { durum, konum: tekBaslik(yanit.headers.location), retryAfter: tekBaslik(yanit.headers['retry-after']) };
      if (durum !== 200) {
        yanit.destroy();
        coz({ ...ust, govde: new Uint8Array() });
        return;
      }
      const parcalar: Buffer[] = [];
      let toplam = 0;
      yanit.on('data', (parca: Buffer) => {
        toplam += parca.length;
        if (toplam > g.azamiBayt) {
          yanit.destroy();
          reddet(new KesifAgHatasi('asiri_buyuk', `Yanıt çok büyük (${g.url.origin})`));
          return;
        }
        parcalar.push(parca);
      });
      yanit.once('end', () => coz({ ...ust, govde: Buffer.concat(parcalar) }));
      yanit.once('error', reddet);
    });
    istek.once('error', reddet);
    istek.end();
  });
}

export interface KesifKapisiSecenekleri {
  /** İzinli kökler (origin + yol öneki), ör. `https://rdap.verisign.com/com/v1/`. */
  kokler: readonly string[];
  /** Ad çözümü (varsayılan dns.lookup, tüm adresler). */
  cozumle?: (ad: string) => Promise<readonly string[]>;
  tasiyici?: KesifTasiyici;
  zamanAsimiMs?: number;
  azamiBayt?: number;
  azamiYonlendirme?: number;
  /** Sabit istek başlıkları (varsayılan RDAP başlıkları); sır taşımaz. */
  basliklar?: Readonly<Record<string, string>>;
  /** Retry-After tarih biçimi için (test). */
  saat?: () => number;
}

export interface KesifJsonYaniti {
  durum: 200 | 404;
  govde: unknown;
  sonUrl: string;
}

export interface KesifGovdeYaniti {
  durum: 200 | 404;
  govde: Uint8Array;
  sonUrl: string;
}

interface Kok {
  origin: string;
  onek: string;
}

function kokCoz(ham: string): Kok {
  const u = new URL(ham);
  return { origin: u.origin, onek: u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/` };
}

/** Retry-After: saniye ya da HTTP tarihi (RFC 9110 §10.2.3); geçmiş tarih 0 sn. */
export function retryAfterSn(deger: string | null, simdi = Date.now()): number | undefined {
  if (deger === null) return undefined;
  const ham = deger.trim();
  if (/^\d+$/.test(ham)) return Number(ham);
  if (!/[a-z]/i.test(ham)) return undefined;
  const ms = Date.parse(ham);
  return Number.isFinite(ms) ? Math.max(0, Math.ceil((ms - simdi) / 1000)) : undefined;
}

/** Sinyal düşerse sözü beklemeden reddeder (alttaki iş sürse de sonucu kullanılmaz). */
export function iptalle<T>(soz: Promise<T>, sinyal: AbortSignal): Promise<T> {
  if (sinyal.aborted) return Promise.reject(sinyal.reason);
  return new Promise<T>((coz, reddet) => {
    const iptal = (): void => { reddet(sinyal.reason); };
    sinyal.addEventListener('abort', iptal, { once: true });
    soz.then(coz, reddet).finally(() => { sinyal.removeEventListener('abort', iptal); });
  });
}

export class KesifKapisi {
  readonly #kokler: readonly Kok[];
  readonly #cozumle: (ad: string) => Promise<readonly string[]>;
  readonly #tasiyici: KesifTasiyici;
  readonly #zamanAsimiMs: number;
  readonly #azamiBayt: number;
  readonly #azamiYonlendirme: number;
  readonly #saat: () => number;
  readonly #basliklar: Readonly<Record<string, string>>;

  constructor(sec: KesifKapisiSecenekleri) {
    this.#kokler = sec.kokler.map(kokCoz);
    this.#cozumle = sec.cozumle ?? (async (ad) => (await lookup(ad, { all: true, verbatim: true })).map((k) => k.address));
    this.#tasiyici = sec.tasiyici ?? kesifIstegiYap;
    this.#zamanAsimiMs = sec.zamanAsimiMs ?? 8000;
    this.#azamiBayt = sec.azamiBayt ?? 262_144;
    this.#azamiYonlendirme = sec.azamiYonlendirme ?? 2;
    this.#saat = sec.saat ?? Date.now;
    this.#basliklar = sec.basliklar ?? KESIF_BASLIKLARI;
  }

  /** İlk URL ve her yönlendirme aynı kuralla: origin + yol öneki. */
  #kokteMi(url: URL): boolean {
    return this.#kokler.some((k) => k.origin === url.origin && url.pathname.startsWith(k.onek));
  }

  async jsonGetir(ham: string, sec: { sinyal?: AbortSignal } = {}): Promise<KesifJsonYaniti> {
    const yanit = await this.govdeGetir(ham, sec);
    if (yanit.durum === 404) return { durum: 404, govde: null, sonUrl: yanit.sonUrl };
    try {
      return { durum: 200, govde: JSON.parse(new TextDecoder().decode(yanit.govde)) as unknown, sonUrl: yanit.sonUrl };
    } catch {
      throw new KesifAgHatasi('gecersiz_yanit', `JSON çözülemedi (${new URL(yanit.sonUrl).origin})`);
    }
  }

  /** Ham gövde: 200 ya da 404; yönlendirme, hız sınırı ve boyut kuralları `jsonGetir` ile aynı. */
  async govdeGetir(ham: string, sec: { sinyal?: AbortSignal } = {}): Promise<KesifGovdeYaniti> {
    let url = this.#urlDenetle(ham, 'izinsiz_hedef');
    if (!this.#kokteMi(url)) {
      throw new KesifAgHatasi('izinsiz_hedef', `İzinli kök değil (${url.origin})`);
    }
    for (let adim = 0; ; adim += 1) {
      const yanit = await this.#adim(url, sec.sinyal);
      if (YONLENDIRME_DURUMLARI.has(yanit.durum)) {
        if (yanit.konum === null || adim >= this.#azamiYonlendirme) {
          throw new KesifAgHatasi('yonlendirme', `Yönlendirme izlenmedi (${url.origin})`);
        }
        let hedef: string;
        try {
          hedef = new URL(yanit.konum, url).href;
        } catch {
          throw new KesifAgHatasi('yonlendirme', `Geçersiz yönlendirme (${url.origin})`);
        }
        url = this.#urlDenetle(hedef, 'yonlendirme');
        if (!this.#kokteMi(url)) {
          throw new KesifAgHatasi('yonlendirme', `Kök dışına yönlendirme (${url.origin})`);
        }
        continue;
      }
      if (yanit.durum === 404) return { durum: 404, govde: new Uint8Array(), sonUrl: url.href };
      if (yanit.durum === 429) {
        throw new KesifAgHatasi('hiz_siniri', `Hız sınırı (${url.origin})`, retryAfterSn(yanit.retryAfter, this.#saat()));
      }
      if (yanit.durum !== 200) throw new KesifAgHatasi('erisilemedi', `HTTP ${yanit.durum} (${url.origin})`);
      if (yanit.govde.byteLength > this.#azamiBayt) throw new KesifAgHatasi('asiri_buyuk', `Yanıt çok büyük (${url.origin})`);
      return { durum: 200, govde: yanit.govde, sonUrl: url.href };
    }
  }

  #urlDenetle(ham: string, kod: 'izinsiz_hedef' | 'yonlendirme'): URL {
    let url: URL;
    try {
      url = new URL(ham);
    } catch {
      throw new KesifAgHatasi(kod, 'Geçersiz URL');
    }
    const ad = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '' || isIP(ad) !== 0) {
      throw new KesifAgHatasi(kod, `İzinsiz hedef (${url.protocol === 'https:' ? url.origin : url.protocol})`);
    }
    return url;
  }

  async #adim(url: URL, dis: AbortSignal | undefined): Promise<KesifTasiyiciYaniti> {
    if (dis?.aborted === true) throw dis.reason;
    // Süre bütçesi ad çözümünü de kapsar; iptal çözümü beklemeden keser.
    const zaman = AbortSignal.timeout(this.#zamanAsimiMs);
    const sinyal = dis === undefined ? zaman : AbortSignal.any([dis, zaman]);
    let adresler: readonly string[];
    try {
      adresler = await iptalle(this.#cozumle(url.hostname), sinyal);
    } catch {
      const disIptal: boolean = dis?.aborted ?? false;
      if (disIptal && dis !== undefined) throw dis.reason;
      if (zaman.aborted) throw new KesifAgHatasi('zaman_asimi', `Zaman aşımı (${url.origin})`);
      throw new KesifAgHatasi('ad_cozulemedi', `Ad çözülemedi (${url.origin})`);
    }
    const ilk = adresler[0];
    if (ilk === undefined) throw new KesifAgHatasi('ad_cozulemedi', `Ad çözülemedi (${url.origin})`);
    if (adresler.some(ozelAdresMi)) throw new KesifAgHatasi('ozel_adres', `Özel adrese çözülen ad (${url.origin})`);
    try {
      return await this.#tasiyici({ url, adres: ilk, basliklar: this.#basliklar, sinyal, azamiBayt: this.#azamiBayt });
    } catch (hata) {
      // Kapanış iptali kendi nedeniyle yükselir (TS daraltmasını bekleme sonrası tazele).
      const disIptal: boolean = dis?.aborted ?? false;
      if (disIptal && dis !== undefined) throw dis.reason;
      if (hata instanceof KesifAgHatasi) throw hata;
      if (zaman.aborted) throw new KesifAgHatasi('zaman_asimi', `Zaman aşımı (${url.origin})`);
      throw new KesifAgHatasi('erisilemedi', `Bağlantı kurulamadı (${url.origin})`);
    }
  }
}

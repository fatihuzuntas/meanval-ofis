// Kapanışta beklenen arka plan işleri (D5 main.ts:114, D6 izlenen.ts:25): finans yenilemesi ve
// envanter senkronu sürerken veritabanı kapanmasın. Kapanış başlayınca yeni iş kabul edilmez;
// bekleme dolarsa süren ağ işine iptal sinyali gider (finans: FetchSarmal sinyali, envanter: gh
// çağrısı beklemeden düşer) ve iptal sonrası son yazım kısa bir süre daha beklenir.
import type { EnvanterSenkronParams, EnvanterSenkronSonucu, FinansGorunumu } from '@ofis/contracts';
import type { AgIstekSecenekleri, FetchSarmal } from '../ag/fetchSarmal.js';
import { FinansServisi } from '../finans/zamanlayici.js';
import type { GhCalistirici } from '../github/ghIstemci.js';
import { EnvanterServisi } from '../github/senkron.js';

/** Kapanışta en çok bu kadar beklenir; sonra süren iş iptal edilir. */
export const KAPANIS_BEKLEME_MS = 25_000;
/** İptalden sonra son yazım (hata/sonuç kaydı) için ek bekleme. */
export const IPTAL_SONRASI_MS = 2_000;

export class KapanisHatasi extends Error {
  constructor() {
    super('Host kapanıyor; yeni arka plan işi başlamaz');
    this.name = 'KapanisHatasi';
  }
}

export class SurenIsler {
  readonly #isler = new Set<Promise<unknown>>();
  readonly #iptal = new AbortController();
  #kapaniyor = false;

  /** Kapanışta iptal edilen sinyal (ağ çağrılarına eklenir). */
  get sinyal(): AbortSignal {
    return this.#iptal.signal;
  }

  izle<T>(is: () => Promise<T>): Promise<T> {
    if (this.#kapaniyor) return Promise.reject(new KapanisHatasi());
    const p = is();
    this.#isler.add(p);
    void p.catch(() => undefined).finally(() => this.#isler.delete(p));
    return p;
  }

  async #bitti(ms: number): Promise<boolean> {
    if (this.#isler.size === 0) return true;
    let zamanlayici: NodeJS.Timeout | undefined;
    const sure = new Promise<false>((coz) => { zamanlayici = setTimeout(() => coz(false), ms); });
    try {
      return await Promise.race([Promise.allSettled([...this.#isler]).then(() => true as const), sure]);
    } finally {
      clearTimeout(zamanlayici);
    }
  }

  /** Yeni işi kapatır, `ms` bekler; bitmediyse iptal eder ve son yazımı `iptalMs` daha bekler. */
  async kapat(ms: number, iptalMs = IPTAL_SONRASI_MS): Promise<boolean> {
    this.#kapaniyor = true;
    if (await this.#bitti(ms)) return true;
    this.#iptal.abort(new KapanisHatasi());
    await this.#bitti(iptalMs);
    return false;
  }
}

/** Ağ çağrılarına kapanış sinyalini ekleyen görünüm (diğer üyeler aynen geçer). */
export function iptalliAg(ag: FetchSarmal, sinyal: AbortSignal): FetchSarmal {
  return new Proxy(ag, {
    get(hedef, ad) {
      if (ad === 'cagir') {
        return (url: string, sec: AgIstekSecenekleri = {}) => {
          if (sinyal.aborted) return Promise.reject(new KapanisHatasi());
          return hedef.cagir(url, { ...sec, sinyal: sec.sinyal === undefined ? sinyal : AbortSignal.any([sec.sinyal, sinyal]) });
        };
      }
      const deger: unknown = Reflect.get(hedef, ad);
      return typeof deger === 'function' ? (deger as (...a: unknown[]) => unknown).bind(hedef) : deger;
    },
  });
}

/**
 * gh çağrısı kapanış iptalinde beklenmeden düşer ve iptal sinyali çalıştırıcıya geçer: varsayılan
 * çalıştırıcı gh alt sürecini sonlandırır (kapanıştan sonra süreç kalmaz).
 */
export function iptalliGh(calistir: GhCalistirici, sinyal: AbortSignal): GhCalistirici {
  return (argumanlar, secenekler) => {
    if (sinyal.aborted) return Promise.reject(new KapanisHatasi());
    const birlesik = secenekler?.sinyal === undefined ? sinyal : AbortSignal.any([secenekler.sinyal, sinyal]);
    return new Promise((coz, reddet) => {
      const birak = () => reddet(new KapanisHatasi());
      sinyal.addEventListener('abort', birak, { once: true });
      calistir(argumanlar, { ...secenekler, sinyal: birlesik }).then(coz, reddet).finally(() => sinyal.removeEventListener('abort', birak));
    });
  };
}

export class IzlenenFinans extends FinansServisi {
  constructor(sec: ConstructorParameters<typeof FinansServisi>[0], readonly suren: SurenIsler = new SurenIsler()) {
    super(sec);
  }

  override yenile(sec: { elle?: boolean } = {}): Promise<FinansGorunumu> {
    return this.suren.izle(() => super.yenile(sec));
  }

  /** Zamanlayıcıyı durdurur, yeni yenilemeyi kapatır ve süreni bekler (dolarsa iptal eder). */
  async kapat(ms = KAPANIS_BEKLEME_MS): Promise<boolean> {
    this.durdur();
    return this.suren.kapat(ms);
  }
}

export class IzlenenEnvanter extends EnvanterServisi {
  constructor(sec: ConstructorParameters<typeof EnvanterServisi>[0], readonly suren: SurenIsler = new SurenIsler()) {
    super(sec);
  }

  override senkron(params?: EnvanterSenkronParams): Promise<EnvanterSenkronSonucu> {
    return this.suren.izle(() => super.senkron(params));
  }

  async kapat(ms = KAPANIS_BEKLEME_MS): Promise<boolean> {
    this.durdur();
    return this.suren.kapat(ms);
  }
}

// RDAP sicil toplayıcısı: `GET <kök>domain/<alan>`; bitiş `events[].expiration`, kayıt şirketi
// `entities[registrar].vcardArray.fn`. Aynı köke iki istek arasında en az `aralikMs` beklenir; 429 alan
// kök, Retry-After (yoksa 60 sn, en çok 1 gün) dolana kadar ağa çıkılmadan `hiz_siniri` döner (bellekte).
import { domainToASCII } from 'node:url';
import type { KesifAgHataKodu } from '@ofis/contracts';
import { KesifAgHatasi, type KesifKapisi } from '../ag/kesifKapisi.js';
import { tld } from './alanAdi.js';
import { rdapKoku } from './rdapKokleri.js';

export interface SicilGozlemi {
  durum: 'tamam' | 'bulunamadi' | 'hata';
  /** ISO-8601 UTC an; yalnız kaynağın verdiği değer. */
  bitis: string | null;
  kayitSirketi: string | null;
  hata: KesifAgHataKodu | null;
  /** `hiz_siniri` yanıtındaki Retry-After (sn). */
  bekleSn?: number;
}

/** Sicil kaynağı: RDAP; RDAP'sız `.tr` için whois (`kesif/whois.ts`). */
export interface SicilToplayici {
  readonly kaynak: 'rdap' | 'whois';
  destekler(alan: string): boolean;
  topla(alan: string, sinyal?: AbortSignal): Promise<SicilGozlemi>;
}

const KAYIT_SIRKETI_AZAMI = 160;
const VARSAYILAN_ENGEL_SN = 60;
const AZAMI_ENGEL_SN = 86_400;
/** Kabul edilen bitiş yılları; dışı bozuk veri sayılır (gün hesabı taşmaz). */
export const BITIS_YIL_ALTI = 1985;
export const BITIS_YIL_USTU = 2200;
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/i;

const nesneMi = (d: unknown): d is Record<string, unknown> => typeof d === 'object' && d !== null && !Array.isArray(d);

/** Takvimce geçerli RFC 3339 anı UTC'ye çevirir; 2026-02-30 gibi yuvarlanacak değer ve aralık dışı yıl null. */
export function rfc3339Coz(ham: string): string | null {
  const m = RFC3339.exec(ham.trim());
  if (m === null) return null;
  const [y, ay, g, sa, dk, sn] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (y < BITIS_YIL_ALTI || y > BITIS_YIL_USTU || sa > 23 || dk > 59 || sn > 59) return null;
  const yerel = new Date(Date.UTC(y, ay - 1, g, sa, dk, sn));
  if (yerel.getUTCMonth() !== ay - 1 || yerel.getUTCDate() !== g) return null;
  const dilim = (m[7] ?? 'Z').toUpperCase();
  let kayma = 0;
  if (dilim !== 'Z') {
    const [ks, kd] = dilim.slice(1).split(':').map(Number) as [number, number];
    if (ks > 23 || kd > 59) return null;
    kayma = (dilim.startsWith('-') ? -1 : 1) * (ks * 60 + kd) * 60_000;
  }
  return new Date(yerel.getTime() - kayma).toISOString().replace('.000Z', 'Z');
}

function bitisCoz(olaylar: unknown): string | null {
  if (!Array.isArray(olaylar)) return null;
  for (const o of olaylar) {
    if (!nesneMi(o) || o['eventAction'] !== 'expiration' || typeof o['eventDate'] !== 'string') continue;
    const bitis = rfc3339Coz(o['eventDate']);
    if (bitis !== null) return bitis;
  }
  return null;
}

/** Yanıt istenen alanın domain nesnesi mi (objectClassName + ldhName ya da unicodeName). */
export function rdapKimlikUyar(json: unknown, alan: string): boolean {
  if (!nesneMi(json) || json['objectClassName'] !== 'domain') return false;
  const ad = (d: unknown): string | null => {
    if (typeof d !== 'string') return null;
    const ascii = domainToASCII(d.trim().replace(/\.$/, '')).toLowerCase();
    return ascii === '' ? null : ascii;
  };
  return (ad(json['ldhName']) ?? ad(json['unicodeName'])) === alan;
}

function kayitSirketiCoz(varliklar: unknown): string | null {
  if (!Array.isArray(varliklar)) return null;
  for (const v of varliklar) {
    if (!nesneMi(v) || !Array.isArray(v['roles']) || !v['roles'].includes('registrar')) continue;
    const vcard: unknown = v['vcardArray'];
    const alanlar: unknown = Array.isArray(vcard) ? vcard[1] : undefined;
    if (!Array.isArray(alanlar)) continue;
    for (const a of alanlar) {
      if (!Array.isArray(a) || a[0] !== 'fn' || typeof a[3] !== 'string') continue;
      const temiz = a[3].replace(/[\p{Cc}]/gu, '').trim().slice(0, KAYIT_SIRKETI_AZAMI);
      if (temiz !== '') return temiz;
    }
  }
  return null;
}

/** Şemaya uymayan alan atılır; hata üretmez. */
export function rdapAyristir(json: unknown): { bitis: string | null; kayitSirketi: string | null } {
  if (!nesneMi(json)) return { bitis: null, kayitSirketi: null };
  return { bitis: bitisCoz(json['events']), kayitSirketi: kayitSirketiCoz(json['entities']) };
}

export interface RdapToplayiciSecenekleri {
  kapi: Pick<KesifKapisi, 'jsonGetir'>;
  bekle?: (ms: number) => Promise<void>;
  saat?: () => number;
  aralikMs?: number;
}

const varsayilanBekle = (ms: number): Promise<void> => new Promise((coz) => { setTimeout(coz, ms).unref(); });

export class RdapToplayici implements SicilToplayici {
  readonly kaynak = 'rdap' as const;
  readonly #kapi: Pick<KesifKapisi, 'jsonGetir'>;
  readonly #bekle: (ms: number) => Promise<void>;
  readonly #saat: () => number;
  readonly #aralikMs: number;
  readonly #sonIstek = new Map<string, number>();
  /** 429 veren kökün yeniden sorulabileceği an. */
  readonly #engel = new Map<string, number>();

  constructor(sec: RdapToplayiciSecenekleri) {
    this.#kapi = sec.kapi;
    this.#bekle = sec.bekle ?? varsayilanBekle;
    this.#saat = sec.saat ?? Date.now;
    this.#aralikMs = sec.aralikMs ?? 1500;
  }

  destekler(alan: string): boolean {
    return rdapKoku(tld(alan)) !== null;
  }

  async topla(alan: string, sinyal?: AbortSignal): Promise<SicilGozlemi> {
    const kok = rdapKoku(tld(alan));
    if (kok === null) return { durum: 'hata', bitis: null, kayitSirketi: null, hata: 'izinsiz_hedef' };
    const origin = new URL(kok).origin;
    const engel = this.#engel.get(origin) ?? 0;
    if (engel > this.#saat()) {
      return {
        durum: 'hata', bitis: null, kayitSirketi: null, hata: 'hiz_siniri', bekleSn: Math.ceil((engel - this.#saat()) / 1000),
      };
    }
    const once = this.#sonIstek.get(origin);
    if (once !== undefined) {
      const kalan = once + this.#aralikMs - this.#saat();
      if (kalan > 0) await this.#bekle(kalan);
    }
    this.#sonIstek.set(origin, this.#saat());
    try {
      const yanit = await this.#kapi.jsonGetir(`${kok}domain/${alan}`, sinyal === undefined ? {} : { sinyal });
      if (yanit.durum === 404) return { durum: 'bulunamadi', bitis: null, kayitSirketi: null, hata: null };
      if (!rdapKimlikUyar(yanit.govde, alan)) {
        return { durum: 'hata', bitis: null, kayitSirketi: null, hata: 'gecersiz_yanit' };
      }
      return { durum: 'tamam', ...rdapAyristir(yanit.govde), hata: null };
    } catch (hata) {
      if (!(hata instanceof KesifAgHatasi)) throw hata;
      if (hata.kod === 'hiz_siniri') {
        const sn = Math.min(hata.bekleSn ?? VARSAYILAN_ENGEL_SN, AZAMI_ENGEL_SN);
        this.#engel.set(origin, this.#saat() + sn * 1000);
      }
      return {
        durum: 'hata', bitis: null, kayitSirketi: null, hata: hata.kod,
        ...(hata.bekleSn === undefined ? {} : { bekleSn: hata.bekleSn }),
      };
    } finally {
      this.#sonIstek.set(origin, this.#saat());
    }
  }
}

// Whois kapısı (TCP 43): yalnız sabit `.tr` sicil sunucusu. Ad çözülür, özel adres reddedilir ve bağlantı
// doğrulanan adrese sabitlenir; yalnız `<alan>\r\n` yazılır. Toplam süre (sıra ve bekleme dahil) 8 sn, yanıt en çok 16 KiB, tek
// bağlantı, istekler arası en az 2 sn. Kaynak: IANA kök veritabanı `.tr` "WHOIS Server" (25 Kas 2026).
import { lookup } from 'node:dns/promises';
import { connect } from 'node:net';
import { AlanAdiSemasi } from '@ofis/contracts';
import { iptalle, KesifAgHatasi } from './kesifKapisi.js';
import { ozelAdresMi } from './ozelAdres.js';

/** `.tr` sicil whois sunucusu (whois.trabis.gov.tr, port 43). */
export const TR_WHOIS_SUNUCUSU = 'whois.trabis.gov.tr';
export const WHOIS_PORTU = 43;

export interface WhoisTasiyiciGirdisi {
  adres: string;
  port: number;
  istek: string;
  sinyal: AbortSignal;
  azamiBayt: number;
}

export type WhoisTasiyici = (g: WhoisTasiyiciGirdisi) => Promise<Uint8Array>;

/** Doğrulanmış adrese bağlanır, isteği yazar, karşı taraf kapatana dek okur; sınır aşımında keser. */
export function whoisIstegiYap(g: WhoisTasiyiciGirdisi): Promise<Uint8Array> {
  return new Promise((coz, reddet) => {
    const parcalar: Buffer[] = [];
    let toplam = 0;
    let bitti = false;
    const soket = connect({ host: g.adres, port: g.port });
    const bitir = (hata: Error | null): void => {
      if (bitti) return;
      bitti = true;
      g.sinyal.removeEventListener('abort', iptal);
      soket.destroy();
      if (hata === null) coz(Buffer.concat(parcalar));
      else reddet(hata);
    };
    const iptal = (): void => { bitir(g.sinyal.reason instanceof Error ? g.sinyal.reason : new Error('iptal')); };
    g.sinyal.addEventListener('abort', iptal, { once: true });
    soket.once('connect', () => { soket.end(g.istek); });
    soket.on('data', (parca: Buffer) => {
      toplam += parca.length;
      if (toplam > g.azamiBayt) {
        bitir(new KesifAgHatasi('asiri_buyuk', 'Whois yanıtı çok büyük'));
        return;
      }
      parcalar.push(parca);
    });
    soket.once('end', () => { bitir(null); });
    soket.once('error', (h) => { bitir(h); });
  });
}

export interface WhoisKapisiSecenekleri {
  sunucu?: string;
  port?: number;
  cozumle?: (ad: string) => Promise<readonly string[]>;
  tasiyici?: WhoisTasiyici;
  zamanAsimiMs?: number;
  azamiBayt?: number;
  aralikMs?: number;
  saat?: () => number;
  bekle?: (ms: number) => Promise<void>;
}

const varsayilanBekle = (ms: number): Promise<void> => new Promise((coz) => { setTimeout(coz, ms).unref(); });

export class WhoisKapisi {
  readonly #sunucu: string;
  readonly #port: number;
  readonly #cozumle: (ad: string) => Promise<readonly string[]>;
  readonly #tasiyici: WhoisTasiyici;
  readonly #zamanAsimiMs: number;
  readonly #azamiBayt: number;
  readonly #aralikMs: number;
  readonly #saat: () => number;
  readonly #bekle: (ms: number) => Promise<void>;
  #sonIstek: number | null = null;
  #kuyruk: Promise<unknown> = Promise.resolve();

  constructor(sec: WhoisKapisiSecenekleri = {}) {
    this.#sunucu = sec.sunucu ?? TR_WHOIS_SUNUCUSU;
    this.#port = sec.port ?? WHOIS_PORTU;
    this.#cozumle = sec.cozumle ?? (async (ad) => (await lookup(ad, { all: true, verbatim: true })).map((k) => k.address));
    this.#tasiyici = sec.tasiyici ?? whoisIstegiYap;
    this.#zamanAsimiMs = sec.zamanAsimiMs ?? 8000;
    this.#azamiBayt = sec.azamiBayt ?? 16_384;
    this.#aralikMs = sec.aralikMs ?? 2000;
    this.#saat = sec.saat ?? Date.now;
    this.#bekle = sec.bekle ?? varsayilanBekle;
  }

  /**
   * `.tr` alanı için ham whois metni; tek bağlantı (sıralı). Hata `KesifAgHatasi` (yalnız kod). Son tarih girişte
   * kurulur: sıra, hız sınırı beklemesi, ad çözümü ve TCP aynı 8 sn sinyalini paylaşır.
   */
  sorgula(alan: string, dis?: AbortSignal): Promise<string> {
    const zaman = AbortSignal.timeout(this.#zamanAsimiMs);
    const sinyal = dis === undefined ? zaman : AbortSignal.any([dis, zaman]);
    const onceki = this.#kuyruk.catch(() => undefined);
    const is = this.#sorgula(alan, dis, zaman, sinyal, onceki);
    // Erken düşen istek de sırayı korur: sonraki, önceki bağlantı bitmeden başlamaz.
    this.#kuyruk = Promise.allSettled([onceki, is]);
    return is;
  }

  async #sorgula(alan: string, dis: AbortSignal | undefined, zaman: AbortSignal, sinyal: AbortSignal,
    onceki: Promise<unknown>): Promise<string> {
    if (!AlanAdiSemasi.safeParse(alan).success || !alan.endsWith('.tr')) {
      throw new KesifAgHatasi('izinsiz_hedef', 'Whois yalnız .tr alanı');
    }
    const iptalHatasi = (): unknown => (dis?.aborted === true ? dis.reason : new KesifAgHatasi('zaman_asimi', 'Whois zaman aşımı'));
    try {
      await iptalle(onceki, sinyal);
      if (this.#sonIstek !== null) {
        const kalan = this.#sonIstek + this.#aralikMs - this.#saat();
        if (kalan > 0) await iptalle(this.#bekle(kalan), sinyal);
      }
    } catch {
      throw iptalHatasi();
    }
    if (sinyal.aborted) throw iptalHatasi();
    this.#sonIstek = this.#saat();
    try {
      let adresler: readonly string[];
      try {
        adresler = await iptalle(this.#cozumle(this.#sunucu), sinyal);
      } catch {
        throw zaman.aborted ? new KesifAgHatasi('zaman_asimi', 'Whois zaman aşımı') : new KesifAgHatasi('ad_cozulemedi', 'Whois adı çözülemedi');
      }
      const ilk = adresler[0];
      if (ilk === undefined) throw new KesifAgHatasi('ad_cozulemedi', 'Whois adı çözülemedi');
      if (adresler.some(ozelAdresMi)) throw new KesifAgHatasi('ozel_adres', 'Whois sunucusu özel adrese çözüldü');
      let govde: Uint8Array;
      try {
        govde = await iptalle(
          this.#tasiyici({ adres: ilk, port: this.#port, istek: `${alan}\r\n`, sinyal, azamiBayt: this.#azamiBayt }), sinyal,
        );
      } catch (hata) {
        if (hata instanceof KesifAgHatasi) throw hata;
        throw zaman.aborted ? new KesifAgHatasi('zaman_asimi', 'Whois zaman aşımı') : new KesifAgHatasi('erisilemedi', 'Whois bağlantısı kurulamadı');
      }
      if (govde.byteLength > this.#azamiBayt) throw new KesifAgHatasi('asiri_buyuk', 'Whois yanıtı çok büyük');
      return new TextDecoder().decode(govde);
    } catch (hata) {
      const disIptal: boolean = dis?.aborted ?? false;
      if (disIptal && dis !== undefined) throw dis.reason;
      throw hata;
    } finally {
      this.#sonIstek = this.#saat();
    }
  }
}

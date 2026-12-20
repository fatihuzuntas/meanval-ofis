// Zarf kabulü (mobil-uygulama §4, §7): röle yalnız imzayı ve üst veriyi doğrular, içeriği açamaz.
import {
  MAC_KIMLIGI,
  protokolHatasiMi,
  zamanDenetle,
  zarfImzaDogrula,
  ZarfSemasi,
  type RoleCercevesi,
  type Zarf,
} from '@ofis/mobil-protokol';
import type { CihazDeposu } from '../cihaz/depo.js';
import { RoleHatasi } from '../http/yanit.js';
import type { Logcu } from '../log.js';
import type { KuyrukDeposu } from './depo.js';

export type Kaynak = { rol: 'mac' | 'tel'; kimlik: string };

/** WS yöneticisinin sağladığı iletim yüzeyi. */
export interface Iletici {
  /** Kimlik çevrimiçiyse çerçeveyi gönderir; gönderildiyse true. */
  gonder(kimlik: string, cerceve: RoleCercevesi): boolean;
  cevrimiciMi(kimlik: string): boolean;
}

export type TeslimAyari = { macAnahtari: string | null; zarfEnBuyuk: number };

export class TeslimServisi {
  readonly #kuyruk: KuyrukDeposu;
  readonly #cihazlar: CihazDeposu;
  readonly #ayar: TeslimAyari;
  readonly #log: Logcu;
  #iletici: Iletici | null = null;

  constructor(kuyruk: KuyrukDeposu, cihazlar: CihazDeposu, ayar: TeslimAyari, log: Logcu) {
    this.#kuyruk = kuyruk;
    this.#cihazlar = cihazlar;
    this.#ayar = ayar;
    this.#log = log;
  }

  ileticiBagla(iletici: Iletici): void {
    this.#iletici = iletici;
  }

  /** Gönderenin Ed25519 açık anahtarı; kayıtsız/iptal ise RoleHatasi. */
  #gonderenAnahtari(kaynak: Kaynak): string {
    if (kaynak.rol === 'mac') {
      if (this.#ayar.macAnahtari === null) throw new RoleHatasi('yetkisiz');
      return this.#ayar.macAnahtari;
    }
    const cihaz = this.#cihazlar.getir(kaynak.kimlik);
    if (cihaz === null) throw new RoleHatasi('cihaz_yok');
    if (cihaz.durum === 'iptal') throw new RoleHatasi('cihaz_iptal');
    if (cihaz.durum !== 'etkin') throw new RoleHatasi('yetkisiz');
    return cihaz.edPub;
  }

  /** Ham zarfı denetler, saklar ve gerekirse iletir; kabul edilen zarf kimliğini döner. */
  async kabul(ham: unknown, kaynak: Kaynak, simdi: number): Promise<string> {
    const json = JSON.stringify(ham) ?? '';
    const boyut = Buffer.byteLength(json);
    if (boyut > this.#ayar.zarfEnBuyuk) throw new RoleHatasi('cok_buyuk');
    const sema = ZarfSemasi.safeParse(ham);
    if (!sema.success) throw new RoleHatasi('gecersiz_istek', 'zarf şeması');
    const zarf = sema.data;
    // Yön ve gönderen bağlantının kimliğiyle tutarlı olmalı.
    const beklenenYon = kaynak.rol === 'mac' ? 'mt' : 'tm';
    const beklenenGonderen = kaynak.rol === 'mac' ? MAC_KIMLIGI : kaynak.kimlik;
    if (zarf.yon !== beklenenYon || zarf.gonderen !== beklenenGonderen) throw new RoleHatasi('yetkisiz', 'yön/gönderen');
    const edAcik = this.#gonderenAnahtari(kaynak);
    if (!(await zarfImzaDogrula(zarf, edAcik))) throw new RoleHatasi('imza_gecersiz');
    try {
      zamanDenetle(zarf, simdi);
    } catch (h) {
      if (protokolHatasiMi(h)) throw new RoleHatasi('zaman_disi', h.kod);
      throw h;
    }
    if (zarf.yon === 'mt') this.#aliciDenetle(zarf.alici);
    if (this.#kuyruk.gorulduMu(zarf.id)) return zarf.id;
    this.#log('zarf.alindi', { kimlik: zarf.id, yon: zarf.yon, boyut });
    if (zarf.canli) {
      // Canlı zarf saklanmaz; alıcı çevrimdışıysa düşer.
      this.#kuyruk.goruldu(zarf.id, zarf.bitis);
      this.#ilet(zarf);
      return zarf.id;
    }
    // ZarfSemasi doğrulanmış nesneyi saklar (fazla alan yok).
    const sonuc = this.#kuyruk.ekle(zarf, JSON.stringify(zarf), boyut);
    if (sonuc === 'yeni') this.#ilet(zarf);
    return zarf.id;
  }

  #aliciDenetle(alici: string): void {
    const cihaz = this.#cihazlar.getir(alici);
    if (cihaz === null) throw new RoleHatasi('cihaz_yok');
    if (cihaz.durum === 'iptal') throw new RoleHatasi('cihaz_iptal');
    if (cihaz.durum !== 'etkin') throw new RoleHatasi('yetkisiz');
  }

  #ilet(zarf: Zarf): void {
    this.#iletici?.gonder(zarf.alici, { t: 'zarf', zarf });
  }

  /** Bakım tiki: süresi dolanları ayıklar, çevrimiçi gönderenlere `suresi_doldu` bildirir. */
  bakim(simdi: number): void {
    for (const gonderen of this.#kuyruk.suresiDolanlariAyikla(simdi)) this.suresiDolanBildir(gonderen);
  }

  /** Gönderen bağlıysa süresi dolan idleri iletir (bağlı değilse saklı kalır). */
  suresiDolanBildir(gonderen: string): void {
    if (this.#iletici === null || !this.#iletici.cevrimiciMi(gonderen)) return;
    const idler = this.#kuyruk.suresiDolanlariAl(gonderen);
    if (idler.length === 0) return;
    this.#iletici.gonder(gonderen, { t: 'suresi_doldu', idler });
    this.#log('suresi_doldu', { kimlik: gonderen, boyut: idler.length });
  }
}

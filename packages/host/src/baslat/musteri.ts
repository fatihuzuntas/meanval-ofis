// Müşteri yansıması kompozisyonu: kesit istemcisi + servis + `musteri.*` RPC. Arka plan yalnız CRM hedefi ve
// `ofis.showcase.defter` anahtarı varken kurulur; yoksa ağ çağrısı, hata kaydı ve zamanlayıcı yok.
// Kapanışta süren eşitleme beklenir, dolarsa ağ çağrısı iptal edilir.
import type { MusteriEsitleSonucu } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import type { Db } from '../db.js';
import { KesitIstemcisi } from '../musteri/istemci.js';
import { musteriMetotlariKaydet, type MusteriKayitSunucusu } from '../musteri/rpc.js';
import { MusteriServisi } from '../musteri/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import type { ShowcaseAnahtarSaglayici } from '../showcase/anahtar.js';
import { iptalliAg, KAPANIS_BEKLEME_MS, SurenIsler } from './izlenen.js';

export class IzlenenMusteri extends MusteriServisi {
  constructor(sec: ConstructorParameters<typeof MusteriServisi>[0], readonly suren: SurenIsler = new SurenIsler()) {
    super(sec);
  }

  override esitle(): Promise<MusteriEsitleSonucu> {
    return this.suren.izle(() => super.esitle());
  }

  /** Zamanlayıcıyı durdurur, yeni eşitlemeyi kapatır ve süreni bekler (dolarsa iptal eder). */
  async kapat(ms = KAPANIS_BEKLEME_MS): Promise<boolean> {
    this.durdur();
    return this.suren.kapat(ms);
  }
}

export interface MusteriKurulumu {
  db: Db;
  ag: FetchSarmal;
  anahtarlar: ShowcaseAnahtarSaglayici;
  yazici: Pick<OlayYazici, 'yaz'>;
  /** Verilmezse RPC kaydı yapılmaz (yalnız servis). */
  sunucu?: MusteriKayitSunucusu;
  saat?: () => number;
}

export interface MusteriKatmani {
  servis: IzlenenMusteri;
  /** Erişim varsa ve zamanlayıcı kapalıysa arka planı açar (açıldıysa true); erişim kalktıysa zamanlayıcıyı durdurur. */
  denetle(): Promise<boolean>;
}

export function musteriKur(k: MusteriKurulumu): MusteriKatmani {
  const suren = new SurenIsler();
  const istemci = new KesitIstemcisi({
    ag: iptalliAg(k.ag, suren.sinyal), anahtarlar: k.anahtarlar, ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  const servis = new IzlenenMusteri({
    db: k.db, istemci, yayinci: k.yazici, ...(k.saat === undefined ? {} : { saat: k.saat }),
  }, suren);
  if (k.sunucu !== undefined) musteriMetotlariKaydet(k.sunucu, servis);
  return {
    servis,
    async denetle() {
      const hazir = await istemci.erisimHazirMi().catch(() => false);
      if (!hazir) {
        if (servis.calisiyor) servis.durdur();
        return false;
      }
      if (servis.calisiyor) return false;
      void servis.baslat().catch(() => undefined);
      return true;
    },
  };
}

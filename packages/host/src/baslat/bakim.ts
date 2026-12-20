// Bakım katmanı: `bakim.*`, `musteri.yerel*` ve `kur.liste` RPC'leri, eşitleme sonrası tarama ve günlük tik. Fiyat önerisi
// etkin katalogdaki bakım tarifesini doğrudan fiyat deposundan okur (katalog yoksa tarife yok). Kur: bakım tikinin
// peşinden TCMB bülteni (yalnız döviz portföyünde; yalnız TRY portföyde sıfır çağrı); yeni kur kartları yeniden kurar.
import { KesifKapisi } from '../ag/kesifKapisi.js';
import { bakimMetotlariKaydet } from '../bakim/rpc.js';
import { BakimServisi } from '../bakim/servis.js';
import { FiyatDepo } from '../fiyat/depo.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { kurMetotlariKaydet } from '../kur/rpc.js';
import { KurServisi, type KurGetirici } from '../kur/servis.js';
import { TCMB_KOKU } from '../kur/tcmb.js';
import { MusteriYerelServisi, musteriYerelMetotlariKaydet } from '../musteri/yerelRpc.js';
import type { OneriServisi } from '../oneri/servis.js';
import { zamanlayiciBaslat } from '../zamanlayici/tik.js';
import type { OneriDisBaglari } from './oneri.js';
import type { ServisDikisleri } from './tipler.js';

export interface BakimKatmani {
  servis: BakimServisi;
  kur: KurServisi;
  tikBaslat(): () => Promise<void>;
}

/** TCMB köküne sırsız GET; yönlendirme izlenmez. `kapali` dikişinde ağ yok. */
export function kurGetiricisi(d: ServisDikisleri['kur']): KurGetirici | null {
  if (d?.kapali === true) return null;
  const kapi = new KesifKapisi({
    kokler: [TCMB_KOKU], azamiYonlendirme: 0, zamanAsimiMs: 5000,
    basliklar: { accept: 'application/xml', 'user-agent': 'kur-istemcisi' },
    ...(d?.cozumle === undefined ? {} : { cozumle: d.cozumle }),
    ...(d?.tasiyici === undefined ? {} : { tasiyici: d.tasiyici }),
  });
  return (url, sinyal) => kapi.govdeGetir(url, sinyal === undefined ? {} : { sinyal });
}

export function bakimKur(
  sunucu: IpcSunucusu, musteri: OneriDisBaglari['musteri'], oneri: OneriServisi, saat: () => number,
  kurDikisi?: ServisDikisleri['kur'],
): BakimKatmani {
  const fiyatDepo = new FiyatDepo(musteri.depo.db);
  const kur = new KurServisi(musteri.depo.db, kurGetiricisi(kurDikisi), saat);
  const servis = new BakimServisi(musteri.depo, oneri, () => musteri.yansimaGuncelMi?.() === true, saat, {
    tarife: () => fiyatDepo.etkin()?.katalog.bakimTarifesi ?? null,
    kur: (para, gun) => kur.gecerli(para, gun),
    kurGuncel: (k, gun) => kur.guncelMi(k, gun),
  });
  bakimMetotlariKaydet(sunucu, servis);
  kurMetotlariKaydet(sunucu, kur);
  // Backend ya da ödeyecek değişince bakım kartları aynı gün yeniden kurulur.
  musteriYerelMetotlariKaydet(sunucu, new MusteriYerelServisi(musteri.depo, () => { servis.tara(saat(), true); }, saat));
  return {
    servis, kur,
    tikBaslat() {
      const iptal = new AbortController();
      const birak = musteri.esitlemeSonrasi?.((degisti) => {
        if (degisti) servis.tara();
        else servis.gunlukTik(saat(), true);
      });
      const durdur = zamanlayiciBaslat({
        saat,
        tik: async ({ simdi, acilis }) => {
          servis.gunlukTik(simdi, acilis);
          const gerekli = servis.hazirMi() && servis.dovizGerekli();
          if (await kur.gunluk(simdi, gerekli, iptal.signal)) servis.tara(saat(), true);
        },
        hata: () => undefined,
      });
      return () => {
        birak?.();
        iptal.abort();
        return durdur();
      };
    },
  };
}

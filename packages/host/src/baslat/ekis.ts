// İş Kabul ek iş modu kompozisyonu: kimlik sözlüğü kaynağı (yansıma müşterileri, müşteri bağları, ofis.yaml
// projeleri, GitHub envanteri), kapsam çıkarımı (İş Kabul çalışanı; yoksa form yolu), `ekIs.*` ve `siteIsi.kartAc`.
import type { OfisYaml } from '@ofis/contracts';
import type { BakimServisi } from '../bakim/servis.js';
import { ekIsMetotlariKaydet } from '../ekis/rpc.js';
import { EkIsServisi, type EkIsCikarimi } from '../ekis/servis.js';
import { siteIsiMetotlariKaydet } from '../ekis/siteRpc.js';
import { SiteIsiServisi } from '../ekis/siteServis.js';
import type { FiyatServisi } from '../fiyat/servis.js';
import type { EnvanterDeposu } from '../github/depo.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { KimlikSozlukKaynagi } from '../kimlik/sozluk.js';
import type { BagDepo } from '../musteri/bagDepo.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';

export interface EkIsKurulumu {
  sunucu: IpcSunucusu;
  musteri: MusteriDepo;
  fiyat: FiyatServisi;
  oneri: OneriServisi;
  bag: Pick<BagDepo, 'hepsi'>;
  bakim: () => BakimServisi | null;
  etkin: () => OfisYaml | null;
  envanterDepo?: Pick<EnvanterDeposu, 'tumRepolar'>;
  cikarim?: EkIsCikarimi;
  saat: () => number;
}

/** Maskelenecek kimlikler; her çağrıda güncel kaynaktan okunur (sözlük yalnız bellekte). */
export function kimlikKaynagiKur(k: Pick<EkIsKurulumu, 'musteri' | 'bag' | 'etkin' | 'envanterDepo'>): KimlikSozlukKaynagi {
  return {
    musteriler: () => k.musteri.musteriler(),
    baglar: () => k.bag.hepsi(),
    projeler: () => Object.entries(k.etkin()?.projeler ?? {}).flatMap(([id, p]) => [
      { id, ad: p.ad ?? null }, ...(p.takmaAd === undefined ? [] : [{ id: p.takmaAd }]),
    ]),
    repolar: () => k.envanterDepo?.tumRepolar() ?? [],
  };
}

export function ekIsKur(k: EkIsKurulumu): EkIsServisi {
  const servis = new EkIsServisi({
    musteri: k.musteri, fiyat: k.fiyat, oneri: k.oneri, bakim: k.bakim, cikarim: k.cikarim ?? null,
    kimlik: kimlikKaynagiKur(k), saat: k.saat,
  });
  ekIsMetotlariKaydet(k.sunucu, servis);
  siteIsiMetotlariKaydet(k.sunucu, new SiteIsiServisi(k.musteri, k.fiyat, k.oneri, k.saat));
  return servis;
}

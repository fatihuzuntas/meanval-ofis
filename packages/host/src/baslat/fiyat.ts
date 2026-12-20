// Fiyat katmanı (`faturaKur` deseni): `fiyat.*` RPC'leri, fiyat kartlarının onay dikişi ve eşitleme sonrası tarama
// (teklif sonuçları, taksit kartı, aylık katalog kartı). Tarama yalnız yerel yansımayı okur; boş ofiste ağ ve model
// çağrısı yok. Katalog boş başlar; kalibrasyon yoksa fiyat üretilmez.
import type { KalibrasyonTaslagi } from '@ofis/contracts';
import type { BakimServisi } from '../bakim/servis.js';
import { FiyatKartTaramasi } from '../ekis/kartlar.js';
import { FiyatKartYazimi } from '../ekis/yazim.js';
import { fiyatMetotlariKaydet } from '../fiyat/rpc.js';
import { FiyatServisi } from '../fiyat/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { OneriServisi } from '../oneri/servis.js';
import type { OneriDisBaglari } from './oneri.js';

export interface FiyatKatmani {
  servis: FiyatServisi;
  /** Onay kutusu uygulayıcısının fiyat kartı dikişi. */
  yazim: FiyatKartYazimi;
  tarama: FiyatKartTaramasi;
  tikBaslat(): () => Promise<void>;
}

export function fiyatKur(
  sunucu: IpcSunucusu, musteri: OneriDisBaglari['musteri'], oneri: OneriServisi, saat: () => number,
  bakim: () => BakimServisi | null = () => null,
  onDolgu: () => KalibrasyonTaslagi | undefined = () => undefined,
): FiyatKatmani {
  const servis = new FiyatServisi(musteri.depo, () => musteri.yansimaGuncelMi?.() === true, saat);
  // Katalog onayı bakım tarifesini değiştirebilir: bakım kartları aynı gün yeniden kurulur.
  fiyatMetotlariKaydet(sunucu, servis, () => { bakim()?.tara(saat(), true); }, onDolgu);
  const yazim = new FiyatKartYazimi(servis, musteri.depo, saat, bakim);
  const tarama = new FiyatKartTaramasi(servis, musteri.depo, oneri, saat);
  return {
    servis, yazim, tarama,
    tikBaslat() {
      // Taksit bayrağı kapalıysa önceki oturumdan kalan kart eşitleme beklemeden kapanır.
      tarama.kapaliTaksitKapat();
      const birak = musteri.esitlemeSonrasi?.(() => { tarama.esitlemeSonrasi(); });
      return () => {
        birak?.();
        return Promise.resolve();
      };
    },
  };
}

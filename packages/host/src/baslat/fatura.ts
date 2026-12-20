// Fatura katmanı (`bakimKur` deseni): `fatura.*` RPC'leri, eşitleme sonrası tarama ve günlük tik. Tarama yalnız
// yerel yansımayı okur; boş ofiste ağ ve model çağrısı yok.
import { faturaMetotlariKaydet } from '../fatura/rpc.js';
import { FaturaServisi } from '../fatura/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { OneriServisi } from '../oneri/servis.js';
import { zamanlayiciBaslat } from '../zamanlayici/tik.js';
import type { OneriDisBaglari } from './oneri.js';

export interface FaturaKatmani {
  servis: FaturaServisi;
  tikBaslat(): () => Promise<void>;
}

export function faturaKur(
  sunucu: IpcSunucusu, musteri: OneriDisBaglari['musteri'], oneri: OneriServisi, saat: () => number,
): FaturaKatmani {
  const servis = new FaturaServisi(musteri.depo, oneri, () => musteri.yansimaGuncelMi?.() === true, saat);
  faturaMetotlariKaydet(sunucu, servis);
  return {
    servis,
    tikBaslat() {
      const birak = musteri.esitlemeSonrasi?.(() => { servis.tara(); });
      const durdur = zamanlayiciBaslat({ saat, tik: ({ simdi }) => servis.gunlukTik(simdi), hata: () => undefined });
      return () => {
        birak?.();
        return durdur();
      };
    },
  };
}

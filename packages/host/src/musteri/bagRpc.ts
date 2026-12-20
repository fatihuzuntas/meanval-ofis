// Müşteri bağı RPC'leri (yalnız `ui`). Kayıt modunda liste `gizli: true` boş döner, yazımlar `kayit_modu`.
import {
  MUSTERI_BAGI_SEMALARI, type MusteriBagiMetodu, type SonucSozlesmesi,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { GIZLI_BAGLAR, MusteriBagiHatasi, type MusteriBagServisi } from './bagServis.js';

export interface BagKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: MusteriBagiMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof MUSTERI_BAGI_SEMALARI;
type Params<M extends MusteriBagiMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends MusteriBagiMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in MusteriBagiMetodu]: (p: Params<M>) => Sonuc<M> };

export function musteriBagiSonucSozlesmesi(ad: MusteriBagiMetodu): SonucSozlesmesi {
  // Bağ değeri yerel yol, repo ve alan adı taşır.
  return { sema: MUSTERI_BAGI_SEMALARI[ad].sonuc, adIcermez: false };
}

export function musteriBagiMetotlariKaydet(sunucu: BagKayitSunucusu, servis: MusteriBagServisi): void {
  const kayitModu = (): void => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda bağ değiştirilemez');
  };
  const isleyiciler: Isleyiciler = {
    'musteri.baglar': (p) => (sunucu.kayitModu.acik ? GIZLI_BAGLAR : servis.baglar(p)),
    'musteri.bagEkle': (p) => { kayitModu(); return { bag: servis.ekle(p) }; },
    'musteri.bagKarar': (p) => { kayitModu(); return { bag: servis.karar(p) }; },
    'musteri.bagSil': (p) => { kayitModu(); return servis.sil(p); },
  };
  for (const ad of Object.keys(isleyiciler) as MusteriBagiMetodu[]) {
    const sema: z.ZodType = MUSTERI_BAGI_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, (params) => {
      const s = sema.safeParse(params ?? {});
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return isle(s.data);
      } catch (hata) {
        if (hata instanceof MusteriBagiHatasi) throw new IpcHatasi(hata.kod, hata.message);
        throw hata;
      }
    }, { roller: ['ui'], sonuc: musteriBagiSonucSozlesmesi(ad) });
  }
}

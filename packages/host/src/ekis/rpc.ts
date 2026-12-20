// `ekIs.*` yöntemleri (yalnız `ui`). Kayıt modunda ikisi de `kayit_modu` döner (model çağrısı ve kart açma yok).
// `ekIs.kapsam` sonucu yerelde geri çevrilmiş talep metni taşır (ad içerebilir); `ekIs.kartAc` yalnız kimlik ve sayı.
import { EK_IS_SEMALARI, type EkIsMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import type { EkIsServisi } from './servis.js';

interface EkIsKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: EkIsMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof EK_IS_SEMALARI;
type Sonuc<M extends EkIsMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in EkIsMetodu]: (p: z.infer<Semalar[M]['params']>) => Sonuc<M> | Promise<Sonuc<M>> };

export function ekIsSonucSozlesmesi(ad: EkIsMetodu): SonucSozlesmesi {
  return { sema: EK_IS_SEMALARI[ad].sonuc, adIcermez: ad === 'ekIs.kartAc' };
}

export function ekIsMetotlariKaydet(sunucu: EkIsKayitSunucusu, servis: EkIsServisi): void {
  const yazmaz = (): void => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda ek iş işlenemez');
  };
  const isleyiciler: Isleyiciler = {
    'ekIs.kapsam': (p) => { yazmaz(); return servis.kapsam(p); },
    'ekIs.kartAc': (p) => { yazmaz(); return servis.kartAc(p); },
  };
  for (const ad of Object.keys(isleyiciler) as EkIsMetodu[]) {
    const sema: z.ZodType = EK_IS_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      const p = sema.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return await isle(p.data);
    }, { roller: ['ui'], sonuc: ekIsSonucSozlesmesi(ad) });
  }
}

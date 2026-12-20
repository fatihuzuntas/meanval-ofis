// Onay kutusu RPC'leri (yalnız `ui`). Kayıt modunda liste `gizli: true` boş döner; önizleme, uygulama, ret ve
// makbuz `kayit_modu` ile reddedilir. Showcase yazımı yalnız `oneri.uygula` + geçerli onay ile gider. Önizlemeden önce
// `onizlemeOncesi` beklenir (ör. kur önbelleği); uygulama ve makbuzdan sonra `uygulamaSonrasi` çağrılır. İkisinin hatası yutulur.
import { ONERI_SEMALARI, type OneriMetodu, type OneriOnizleParams, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { GIZLI_ONERI_LISTESI, OneriHatasi, type OneriServisi } from './servis.js';
import type { OneriUygulayici } from './uygula.js';

export interface OneriKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: OneriMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof ONERI_SEMALARI;
type Params<M extends OneriMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends OneriMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in OneriMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

export function oneriSonucSozlesmesi(ad: OneriMetodu): SonucSozlesmesi {
  // Kartlar alan adı, repo ve hizmet kimliği taşır.
  return { sema: ONERI_SEMALARI[ad].sonuc, adIcermez: false };
}

export interface OneriKancalari {
  onizlemeOncesi?: (p: OneriOnizleParams) => Promise<void>;
  uygulamaSonrasi?: (oneriId: number) => void;
}

export function oneriMetotlariKaydet(
  sunucu: OneriKayitSunucusu, servis: OneriServisi, uygulayici: OneriUygulayici, kanca: OneriKancalari = {},
): void {
  const kayitModu = (): void => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda öneri işlenemez');
  };
  // Kanca yoksa sonuç sözü olduğu gibi döner (ek mikro görev yok).
  const sonra = <T>(oneriId: number, soz: Promise<T>): Promise<T> => {
    const is = kanca.uygulamaSonrasi;
    if (is === undefined) return soz;
    return soz.then((sonuc) => {
      try {
        is(oneriId);
      } catch {
        // Yerel iz yazılamadıysa Showcase yazımı yine tamamdır.
      }
      return sonuc;
    });
  };
  const isleyiciler: Isleyiciler = {
    'oneri.liste': (p) => (sunucu.kayitModu.acik ? GIZLI_ONERI_LISTESI : servis.liste(p)),
    'oneri.onizle': (p) => {
      kayitModu();
      const once = kanca.onizlemeOncesi;
      if (once === undefined) return uygulayici.onizle(p);
      return once(p).catch(() => undefined).then(() => {
        kayitModu();
        return uygulayici.onizle(p);
      });
    },
    'oneri.uygula': (p) => { kayitModu(); return sonra(p.oneriId, uygulayici.uygula(p)); },
    'oneri.reddet': (p) => { kayitModu(); return servis.reddet(p); },
    'oneri.makbuzAl': (p) => { kayitModu(); return sonra(p.oneriId, uygulayici.makbuzAl(p)); },
  };
  for (const ad of Object.keys(isleyiciler) as OneriMetodu[]) {
    const sema: z.ZodType = ONERI_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      const s = sema.safeParse(params ?? {});
      if (!s.success && ad === 'oneri.onizle' && (params !== null && typeof params === 'object' && 'girdi' in params)) {
        if (sunucu.kayitModu.acik) kayitModu();
        throw new IpcHatasi('girdi_gecersiz', 'Önizleme girdisi geçersiz');
      }
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return await isle(s.data);
      } catch (hata) {
        if (hata instanceof OneriHatasi) throw new IpcHatasi(hata.kod, hata.message);
        throw hata;
      }
    }, { roller: ['ui'], sonuc: oneriSonucSozlesmesi(ad) });
  }
}

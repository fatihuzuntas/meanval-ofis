// Netleştirme RPC'leri (yalnız `ui`). Kayıt modunda okumalar (`kuyruk`, `kart`) `gizli: true` boş döner;
// bütün yazımlar ve `yenile` `kayit_modu` ile reddedilir. Showcase yazımı yalnız `netlestirme.yaz` + onay ile.
import { NETLESTIRME_SEMALARI, type NetlestirmeMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { kartliSonucuSigdir } from './butce.js';
import { NetlestirmeHatasi } from './depo.js';
import { GIZLI_KART, GIZLI_KUYRUK, type NetlestirmeServisi } from './servis.js';
import type { NetlestirmeYazici } from './yazim.js';

export interface NetlestirmeKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: NetlestirmeMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof NETLESTIRME_SEMALARI;
type Params<M extends NetlestirmeMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends NetlestirmeMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in NetlestirmeMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

export function netlestirmeSonucSozlesmesi(ad: NetlestirmeMetodu): SonucSozlesmesi {
  // Kart ve kuyruk müşteri, alan adı, repo ve yerel yol taşır.
  return { sema: NETLESTIRME_SEMALARI[ad].sonuc, adIcermez: false };
}

export function netlestirmeMetotlariKaydet(
  sunucu: NetlestirmeKayitSunucusu,
  servis: NetlestirmeServisi,
  yazici: NetlestirmeYazici,
): void {
  const kayitModu = (): void => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda netleştirme değiştirilemez');
  };
  const isleyiciler: Isleyiciler = {
    'netlestirme.kuyruk': (p) => (sunucu.kayitModu.acik ? GIZLI_KUYRUK(p.kapsam ?? 'acik') : servis.kuyruk(p)),
    'netlestirme.yenile': () => { kayitModu(); return servis.yenile(); },
    'netlestirme.kart': (p) => (sunucu.kayitModu.acik ? GIZLI_KART : servis.kart(p)),
    'netlestirme.taslakKaydet': (p) => { kayitModu(); return servis.taslakKaydet(p); },
    'netlestirme.ertele': (p) => { kayitModu(); return servis.ertele(p); },
    'netlestirme.topluEle': (p) => { kayitModu(); return servis.topluEle(p); },
    'netlestirme.geriAl': (p) => { kayitModu(); return servis.geriAl(p); },
    'netlestirme.onizle': (p) => { kayitModu(); return yazici.onizle(p); },
    'netlestirme.onayReddet': (p) => { kayitModu(); return yazici.onayReddet(p); },
    'netlestirme.yaz': (p) => { kayitModu(); return yazici.yaz(p); },
    'netlestirme.makbuzAl': (p) => { kayitModu(); return yazici.makbuzAl(p); },
  };
  for (const ad of Object.keys(isleyiciler) as NetlestirmeMetodu[]) {
    const sema: z.ZodType = NETLESTIRME_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      const s = sema.safeParse(params ?? {});
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return kartliSonucuSigdir(await isle(s.data));
      } catch (hata) {
        if (hata instanceof NetlestirmeHatasi) throw new IpcHatasi(hata.kod, hata.message);
        throw hata;
      }
    }, { roller: ['ui'], sonuc: netlestirmeSonucSozlesmesi(ad) });
  }
}

// `siteIsi.kartAc` (yalnız `ui`): yeni site bedeli kartı. Kayıt modunda `kayit_modu`; sonuç yalnız kimlik.
import { SITE_ISI_SEMALARI, type SiteIsiMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import type { SiteIsiServisi } from './siteServis.js';

interface SiteIsiKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: SiteIsiMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

export function siteIsiSonucSozlesmesi(ad: SiteIsiMetodu): SonucSozlesmesi {
  return { sema: SITE_ISI_SEMALARI[ad].sonuc, adIcermez: true };
}

export function siteIsiMetotlariKaydet(sunucu: SiteIsiKayitSunucusu, servis: SiteIsiServisi): void {
  sunucu.metotKaydet('siteIsi.kartAc', (params) => {
    const p = SITE_ISI_SEMALARI['siteIsi.kartAc'].params.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda site işi işlenemez');
    return servis.kartAc(p.data);
  }, { roller: ['ui'], sonuc: siteIsiSonucSozlesmesi('siteIsi.kartAc') });
}

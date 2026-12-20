// `musteri.eksikKartAc` ve `musteri.eksikIslemAc` (yalnız `ui`): Eksikler düzeltme ve işlem kartları. Kayıt modunda
// `kayit_modu`; sonuç yalnız kimlik.
import {
  MUSTERI_EKSIK_SEMALARI, MUSTERI_ISLEM_SEMALARI, type MusteriEksikMetodu, type MusteriIslemMetodu, type SonucSozlesmesi,
} from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import type { EksikIslemServisi } from './islemKartAc.js';
import type { EksikKartServisi } from './kartAc.js';

interface EksikKartKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: MusteriEksikMetodu | MusteriIslemMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

export function eksikKartSonucSozlesmesi(): SonucSozlesmesi {
  return { sema: MUSTERI_EKSIK_SEMALARI['musteri.eksikKartAc'].sonuc, adIcermez: true };
}

export function eksikKartMetoduKaydet(sunucu: EksikKartKayitSunucusu, servis: Pick<EksikKartServisi, 'kartAc'>): void {
  sunucu.metotKaydet('musteri.eksikKartAc', (params) => {
    const p = MUSTERI_EKSIK_SEMALARI['musteri.eksikKartAc'].params.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda kart açılamaz');
    return servis.kartAc(p.data);
  }, { roller: ['ui'], sonuc: eksikKartSonucSozlesmesi() });
}

export function eksikIslemMetoduKaydet(sunucu: EksikKartKayitSunucusu, servis: Pick<EksikIslemServisi, 'islemAc'>): void {
  const sema = MUSTERI_ISLEM_SEMALARI['musteri.eksikIslemAc'];
  sunucu.metotKaydet('musteri.eksikIslemAc', (params) => {
    const p = sema.params.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda kart açılamaz');
    return servis.islemAc(p.data);
  }, { roller: ['ui'], sonuc: { sema: sema.sonuc, adIcermez: true } });
}

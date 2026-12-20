// `fatura.*` yöntemleri (yalnız `ui`). Kayıt modunda kuyruk ve ayar `gizli: true` döner; kart açma, ayar yazımı ve
// alacak işareti `kayit_modu`. Kuyruk müşteri adı ve belge numarası taşır; diğerleri yalnız kimlik ve ayar.
import { FATURA_SEMALARI, type FaturaMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { GIZLI_FATURA_KUYRUGU } from './gorunum.js';
import { FaturaHatasi, type FaturaServisi } from './servis.js';

interface FaturaKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: FaturaMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof FATURA_SEMALARI;
type Isleyiciler = { [M in FaturaMetodu]: (p: z.infer<Semalar[M]['params']>) => z.infer<Semalar[M]['sonuc']> };

export function faturaSonucSozlesmesi(ad: FaturaMetodu): SonucSozlesmesi {
  return { sema: FATURA_SEMALARI[ad].sonuc, adIcermez: ad !== 'fatura.kuyruk' };
}

export function faturaMetotlariKaydet(sunucu: FaturaKayitSunucusu, servis: FaturaServisi): void {
  const yazmaz = (): void => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda fatura ayarı yazılamaz');
  };
  const isleyiciler: Isleyiciler = {
    'fatura.kuyruk': (p) => (sunucu.kayitModu.acik ? GIZLI_FATURA_KUYRUGU : servis.kuyruk(p)),
    'fatura.kartAc': (p) => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda fatura kartı açılamaz');
      return servis.kartAc(p.odemeId);
    },
    'fatura.ayar': () => (sunucu.kayitModu.acik ? { gizli: true, varsayilan: 'gerekmez' } : servis.ayar()),
    'fatura.ayarKaydet': (p) => { yazmaz(); return servis.ayarKaydet(p.varsayilan); },
    'fatura.gerekli': (p) => { yazmaz(); return servis.gerekli(p); },
  };
  for (const ad of Object.keys(isleyiciler) as FaturaMetodu[]) {
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, (params) => {
      const p = FATURA_SEMALARI[ad].params.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return isle(p.data);
      } catch (hata) {
        if (hata instanceof FaturaHatasi) throw new IpcHatasi(hata.kod, hata.message);
        throw hata;
      }
    }, { roller: ['ui'], sonuc: faturaSonucSozlesmesi(ad) });
  }
}

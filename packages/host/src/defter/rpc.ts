// Defter RPC'leri (yalnız `ui` rolü). Kayıt modunda liste `gizli: true` boş döner, yazımlar reddedilir.
import { DEFTER_SEMALARI, type DefterMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { DefterHatasi } from './hata.js';
import { GIZLI_DEFTER, type DefterServisi } from './servis.js';

export interface DefterKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: DefterMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof DEFTER_SEMALARI;
type Params<M extends DefterMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends DefterMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in DefterMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

// Liste proje adı ve görev başlığı taşır; yazım sonuçları yalnız uuid + revizyon.
const AD_ICERMEZ: Readonly<Record<DefterMetodu, boolean>> = {
  'defter.liste': false,
  'defter.kaydet': true,
  'defter.sil': true,
};

export function defterSonucSozlesmesi(ad: DefterMetodu): SonucSozlesmesi {
  return { sema: DEFTER_SEMALARI[ad].sonuc, adIcermez: AD_ICERMEZ[ad] };
}

function hataCevir(hata: unknown): never {
  if (hata instanceof DefterHatasi) throw new IpcHatasi(hata.kod, hata.message);
  throw hata;
}

export function defterMetotlariKaydet(sunucu: DefterKayitSunucusu, servis: DefterServisi): void {
  const acik = (): boolean => sunucu.kayitModu.acik;
  const yazim = (): void => {
    if (acik()) throw new IpcHatasi('kayit_modu', 'Kayıt modunda defter düzenlenemez');
  };
  const isleyiciler: Isleyiciler = {
    'defter.liste': async (p) => {
      if (acik()) return GIZLI_DEFTER;
      const sonuc = await servis.liste(p);
      // Beklerken mod açıldıysa satırlar gitmez.
      return acik() ? GIZLI_DEFTER : sonuc;
    },
    'defter.kaydet': (p) => {
      yazim();
      return servis.kaydet(p);
    },
    'defter.sil': (p) => {
      yazim();
      return servis.sil(p);
    },
  };
  for (const ad of Object.keys(isleyiciler) as DefterMetodu[]) {
    const sema: z.ZodType = DEFTER_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      const s = sema.safeParse(params);
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return await isle(s.data);
      } catch (hata) {
        return hataCevir(hata);
      }
    }, { roller: ['ui'], sonuc: defterSonucSozlesmesi(ad) });
  }
}

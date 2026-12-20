// Keşif RPC'leri (yalnız `ui` rolü). Kayıt modunda liste `gizli: true` boş döner; elle ekle/sil ve alan
// parametreli tarama reddedilir.
import { KESIF_SEMALARI, type KesifMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { KesifHatasi } from './hata.js';
import { GIZLI_KESIF, type KesifServisi } from './servis.js';

export interface KesifKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: KesifMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof KESIF_SEMALARI;
type Params<M extends KesifMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends KesifMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in KesifMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

// Liste ve yazım sonuçları alan adı taşır; tara yalnız sayı döner.
const AD_ICERMEZ: Readonly<Record<KesifMetodu, boolean>> = {
  'kesif.liste': false,
  'kesif.tara': true,
  'kesif.alanEkle': false,
  'kesif.alanSil': false,
};

export function kesifSonucSozlesmesi(ad: KesifMetodu): SonucSozlesmesi {
  return { sema: KESIF_SEMALARI[ad].sonuc, adIcermez: AD_ICERMEZ[ad] };
}

function hataCevir(hata: unknown): never {
  if (hata instanceof KesifHatasi) throw new IpcHatasi(hata.kod, hata.message);
  throw hata;
}

export function kesifMetotlariKaydet(sunucu: KesifKayitSunucusu, servis: KesifServisi): void {
  const acik = (): boolean => sunucu.kayitModu.acik;
  const yazim = (): void => {
    if (acik()) throw new IpcHatasi('kayit_modu', 'Kayıt modunda keşif listesi düzenlenemez');
  };
  const isleyiciler: Isleyiciler = {
    'kesif.liste': async (p) => {
      if (acik()) return GIZLI_KESIF;
      const sonuc = await Promise.resolve(servis.liste(p));
      // Beklerken mod açıldıysa alan adları gitmez.
      return acik() ? GIZLI_KESIF : sonuc;
    },
    // Alan parametreli tarama kayıt modunda üyelik sızdırmasın diye sabit hatayla reddedilir.
    'kesif.tara': (p) => {
      if (p.alan !== undefined) yazim();
      return servis.tara(p);
    },
    'kesif.alanEkle': (p) => {
      yazim();
      return servis.alanEkle(p);
    },
    'kesif.alanSil': (p) => {
      yazim();
      return servis.alanSil(p);
    },
  };
  for (const ad of Object.keys(isleyiciler) as KesifMetodu[]) {
    const sema: z.ZodType = KESIF_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      const s = sema.safeParse(params);
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return await isle(s.data);
      } catch (hata) {
        return hataCevir(hata);
      }
    }, { roller: ['ui'], sonuc: kesifSonucSozlesmesi(ad) });
  }
}

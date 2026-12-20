// Müşteri RPC'leri (yalnız `ui` rolü). Kayıt modunda liste, detay ve finans dökümü `gizli: true` boş döner (üyelik de
// sızmaz: bilinmeyen kimlik aynı gövdeyi alır); eşitleme yalnız sayı ve durum döndürür.
import { MUSTERI_SEMALARI, type MusteriMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import {
  GIZLI_MUSTERI_DETAYI, GIZLI_MUSTERI_FINANS_DOKUMU, GIZLI_MUSTERI_LISTESI, MusteriHatasi, type MusteriServisi,
} from './servis.js';

export interface MusteriKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: MusteriMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof MUSTERI_SEMALARI;
type Params<M extends MusteriMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends MusteriMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in MusteriMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

// Liste, detay ve finans dökümü müşteri adı taşır; eşitleme yalnız sayı ve durum.
const AD_ICERMEZ: Readonly<Record<MusteriMetodu, boolean>> = {
  'musteri.liste': false,
  'musteri.detay': false,
  'musteri.esitle': true,
  'musteri.finansDokumu': false,
};

export function musteriSonucSozlesmesi(ad: MusteriMetodu): SonucSozlesmesi {
  return { sema: MUSTERI_SEMALARI[ad].sonuc, adIcermez: AD_ICERMEZ[ad] };
}

export function musteriMetotlariKaydet(sunucu: MusteriKayitSunucusu, servis: MusteriServisi): void {
  const acik = (): boolean => sunucu.kayitModu.acik;
  const isleyiciler: Isleyiciler = {
    'musteri.liste': (p) => {
      if (acik()) return GIZLI_MUSTERI_LISTESI;
      return servis.liste(p);
    },
    'musteri.detay': (p) => {
      if (acik()) return GIZLI_MUSTERI_DETAYI;
      return servis.detay(p);
    },
    'musteri.esitle': () => servis.esitle(),
    'musteri.finansDokumu': () => (acik() ? GIZLI_MUSTERI_FINANS_DOKUMU : servis.finansDokumu()),
  };
  for (const ad of Object.keys(isleyiciler) as MusteriMetodu[]) {
    const sema: z.ZodType = MUSTERI_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      const s = sema.safeParse(params ?? {});
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return await isle(s.data);
      } catch (hata) {
        if (hata instanceof MusteriHatasi) throw new IpcHatasi(hata.kod, hata.message);
        throw hata;
      }
    }, { roller: ['ui'], sonuc: musteriSonucSozlesmesi(ad) });
  }
}

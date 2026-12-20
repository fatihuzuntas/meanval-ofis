// Bağlantılar RPC kaydı: 8 metodun hepsi yalnız `ui` rolü; kayıt modunda hepsi kapalı.
// Param şemaları contracts'tan; şema dışı girdi `gecersiz_istek` (mesaj girdiyi yansıtmaz).
// Ayrı kayıt arayüzü: `baglanti.*` adları MetodSemasi'ye bütünleştirmede eklenecek.
import {
  BAGLANTI_SEMALARI, type BaglantiMetodu, type SonucSozlesmesi,
} from '@ofis/contracts';
import type { z } from 'zod';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import type { BaglantiServisi } from './servis.js';

export interface BaglantiKayitSunucusu {
  metotKaydet(ad: BaglantiMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof BAGLANTI_SEMALARI;
type Params<M extends BaglantiMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends BaglantiMetodu> = z.infer<Semalar[M]['sonuc']>;
type Isleyiciler = { [M in BaglantiMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

// Bot adı ya da panel kimliği taşıyanlar adIcermez: false.
const AD_ICERMEZ: Readonly<Record<BaglantiMetodu, boolean>> = {
  'baglanti.durum': false,
  'baglanti.telegramBotYaz': false,
  'baglanti.telegramEslemeBaslat': false,
  'baglanti.telegramEslemeDurum': false,
  'baglanti.coolifyYaz': false,
  'baglanti.googleIstemciYaz': true,
  'baglanti.telegramEslemeIptal': true,
  'baglanti.telegramPinAyarla': true,
  'baglanti.sirSil': true,
};

const TAMAM = { tamam: true } as const;

export function baglantiSonucSozlesmesi(ad: BaglantiMetodu): SonucSozlesmesi {
  return { sema: BAGLANTI_SEMALARI[ad].sonuc, adIcermez: AD_ICERMEZ[ad] };
}

export function baglantiMetotlariKaydet(
  sunucu: BaglantiKayitSunucusu, servis: BaglantiServisi, kayitModuAcik: () => boolean,
): void {
  const isleyiciler: Isleyiciler = {
    'baglanti.durum': () => servis.durum(),
    'baglanti.telegramBotYaz': (p) => servis.telegramBotYaz(p.token),
    'baglanti.telegramEslemeBaslat': () => servis.eslemeBaslat(),
    'baglanti.telegramEslemeDurum': (p) => servis.eslemeDurum(p.eslemeId),
    'baglanti.telegramEslemeIptal': async (p) => {
      await servis.eslemeIptal(p.eslemeId);
      return TAMAM;
    },
    'baglanti.telegramPinAyarla': (p) => {
      servis.pinAyarla(p.pin);
      return TAMAM;
    },
    'baglanti.coolifyYaz': (p) => servis.coolifyYaz(p),
    'baglanti.googleIstemciYaz': (p) => { servis.googleIstemciYaz(p); return TAMAM; },
    'baglanti.sirSil': (p) => {
      servis.sirSil(p.hedef);
      return TAMAM;
    },
  };
  for (const ad of Object.keys(isleyiciler) as BaglantiMetodu[]) {
    const sema: z.ZodType = BAGLANTI_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, (params) => {
      if (kayitModuAcik()) throw new IpcHatasi('kayit_modu', 'Bağlantılar kayıt modunda kapalı');
      const s = sema.safeParse(params ?? {});
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return isle(s.data);
    }, { roller: ['ui'], sonuc: baglantiSonucSozlesmesi(ad) });
  }
}

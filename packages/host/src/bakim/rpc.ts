import { BAKIM_SEMALARI, type BakimMetodu, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { GIZLI_SERIT } from './gorunum.js';
import { GIZLI_DURUM, type BakimServisi } from './servis.js';

interface BakimKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: BakimMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof BAKIM_SEMALARI;
type Isleyiciler = { [M in BakimMetodu]: (p: z.infer<Semalar[M]['params']>) => z.infer<Semalar[M]['sonuc']> };

export function bakimSonucSozlesmesi(ad: BakimMetodu): SonucSozlesmesi {
  return { sema: BAKIM_SEMALARI[ad].sonuc, adIcermez: ad === 'bakim.tara' };
}

export function bakimMetotlariKaydet(sunucu: BakimKayitSunucusu, servis: BakimServisi): void {
  const isleyiciler: Isleyiciler = {
    'bakim.durum': () => sunucu.kayitModu.acik ? GIZLI_DURUM : servis.durum(),
    'bakim.serit': (p) => sunucu.kayitModu.acik ? GIZLI_SERIT : servis.serit(p.musteriId),
    'bakim.tara': () => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda bakım taranamaz');
      if (!servis.hazirMi()) throw new IpcHatasi('yansima_eski', 'Bakım için güncel Showcase v3 kesiti gerekli');
      return servis.tara();
    },
  };
  for (const ad of Object.keys(isleyiciler) as BakimMetodu[]) {
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, (params) => {
      const p = BAKIM_SEMALARI[ad].params.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return isle(p.data);
    }, { roller: ['ui'], sonuc: bakimSonucSozlesmesi(ad) });
  }
}

// `ozet.brifing` RPC'si (yalnız `ui` rolü, yalnız istek üzerine). Kayıt modunda `gizli: true` boş brifing döner.
import { BRIFING_SEMALARI, type BrifingMetodu, type OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { brifingDerle, GIZLI_BRIFING } from './brifing.js';

export interface BrifingKayitSunucusu {
  readonly kayitModu: { readonly acik: boolean };
  metotKaydet(ad: BrifingMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

export interface BrifingKurulumu {
  db: Db;
  saat?: () => number;
  /** Onaylı yapılandırma; telafi ve ipucu sayısı yetim satırları dışarıda bırakır. */
  etkin?: () => OfisYaml | null;
}

export function brifingMetotlariKaydet(sunucu: BrifingKayitSunucusu, k: BrifingKurulumu): void {
  const saat = k.saat ?? Date.now;
  const semalar = BRIFING_SEMALARI['ozet.brifing'];
  // Sonuç yalnız sayı ve boole taşır (serbest metin yok): adIcermez.
  sunucu.metotKaydet('ozet.brifing', (params) => {
    const s = semalar.params.safeParse(params ?? {});
    if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    if (sunucu.kayitModu.acik) return GIZLI_BRIFING;
    return brifingDerle(k.db, saat(), k.etkin?.());
  }, { roller: ['ui'], sonuc: { sema: semalar.sonuc, adIcermez: true } });
}

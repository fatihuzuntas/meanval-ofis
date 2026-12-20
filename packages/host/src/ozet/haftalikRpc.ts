// `ozet.haftalik` RPC'si (yalnız `ui` rolü). Kayıt modunda `gizli: true` boş özet döner (defterdeki GIZLI_DEFTER kararı).
import { HAFTALIK_SEMALARI, type HaftalikMetodu } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { GIZLI_HAFTALIK, haftalikDerle } from './haftalik.js';

export interface HaftalikKayitSunucusu {
  readonly kayitModu: { readonly acik: boolean };
  metotKaydet(ad: HaftalikMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

export interface HaftalikKurulumu {
  db: Db;
  saat?: () => number;
}

export function haftalikMetotlariKaydet(sunucu: HaftalikKayitSunucusu, k: HaftalikKurulumu): void {
  const saat = k.saat ?? Date.now;
  const semalar = HAFTALIK_SEMALARI['ozet.haftalik'];
  sunucu.metotKaydet('ozet.haftalik', (params) => {
    const s = semalar.params.safeParse(params ?? {});
    if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    if (sunucu.kayitModu.acik) return GIZLI_HAFTALIK;
    return haftalikDerle(k.db, saat());
  }, { roller: ['ui'], sonuc: { sema: semalar.sonuc, adIcermez: false } });
}

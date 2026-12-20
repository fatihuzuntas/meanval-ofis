// `kur.liste` (yalnız `ui`): Finans → Kurlar. Kayıt modunda `gizli` boş; sonuç `SONUC_SOZLESMELERI` ile doğrulanır.
import { KurListeParamsSemasi } from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { GIZLI_KUR_LISTESI, type KurServisi } from './servis.js';

interface KurKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: 'kur.liste', isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

export function kurMetotlariKaydet(sunucu: KurKayitSunucusu, servis: Pick<KurServisi, 'liste'>): void {
  sunucu.metotKaydet('kur.liste', (params) => {
    const p = KurListeParamsSemasi.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return sunucu.kayitModu.acik ? GIZLI_KUR_LISTESI : servis.liste(p.data.limit);
  }, { roller: ['ui'] });
}

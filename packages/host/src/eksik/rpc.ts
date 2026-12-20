import { MusteriEksiklerParamsSemasi, MusteriEksiklerSonucuSemasi, type MusteriEksiklerSonucu } from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import type { EksikServisi } from './servis.js';

export interface EksikOkumaSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: 'musteri.eksikler', isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

const GIZLI: MusteriEksiklerSonucu = {
  gizli: true, durum: 'erisim_yok', kesitAt: null, musteriler: [],
  sayilar: { musteri: 0, toplam: 0, yazilabilir: 0, saltOkunur: 0 },
};

export function eksikOkumaKaydet(sunucu: EksikOkumaSunucusu, servis: Pick<EksikServisi, 'eksikler'>): void {
  sunucu.metotKaydet('musteri.eksikler', (params) => {
    if (!MusteriEksiklerParamsSemasi.safeParse(params ?? {}).success) {
      throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    }
    return sunucu.kayitModu.acik ? GIZLI : servis.eksikler();
  }, { roller: ['ui'], sonuc: { sema: MusteriEksiklerSonucuSemasi, adIcermez: false } });
}

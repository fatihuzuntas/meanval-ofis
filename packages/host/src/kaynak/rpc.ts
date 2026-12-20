// `kaynak.durum` RPC kaydı (yalnız `ui` rolü, kayıt modunda da açık; sonuç sözleşmesi contracts'tan).
import { KaynakDurumParamsSemasi } from '@ofis/contracts';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KaynakIzleyici } from './izleyici.js';

export function kaynakMetotlariKaydet(
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>,
  izleyici: Pick<KaynakIzleyici, 'durum'>,
): void {
  sunucu.metotKaydet(
    'kaynak.durum',
    (params) => {
      const p = KaynakDurumParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return izleyici.durum();
    },
    { roller: ['ui'] },
  );
}

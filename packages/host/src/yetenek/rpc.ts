// `yetenek.liste` ve `yetenek.yokla` RPC kaydı (plan §23.5, §25.2). Renderer yol/sunucu adı/sır göndermez.
import { YetenekListeParamsSemasi, YetenekYoklaParamsSemasi } from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { YetenekServisi } from './servis.js';

export function yetenekMetotlariKaydet(sunucu: IpcSunucusu, servis: YetenekServisi): void {
  sunucu.metotKaydet(
    'yetenek.liste',
    async (params) => {
      const p = YetenekListeParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return servis.liste(p.data);
    },
    { roller: ['ui'] },
  );
  sunucu.metotKaydet(
    'yetenek.yokla',
    async (params) => {
      const p = YetenekYoklaParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return servis.yokla(p.data);
    },
    { roller: ['ui'] },
  );
}

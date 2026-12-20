import { EylemParamsSemasi, OnayCozParamsSemasi } from '@ofis/contracts';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KalkanServisi } from './servis.js';

export function kalkanMetotlariKaydet(sunucu: Pick<IpcSunucusu, 'metotKaydet'>, servis: KalkanServisi): void {
  sunucu.metotKaydet('onay.coz', p => {
    const sonuc = OnayCozParamsSemasi.safeParse(p);
    if (!sonuc.success) throw new IpcHatasi('gecersiz_istek', 'Onay parametreleri geçersiz');
    return servis.onayCoz(sonuc.data.onayId, sonuc.data.izin);
  });
  sunucu.metotKaydet('eylem.yurut', p => servis.eylemYurut(eylemId(p)));
  sunucu.metotKaydet('eylem.reddet', p => servis.oneriler.reddet(eylemId(p)));
}

function eylemId(p: unknown): string {
  const sonuc = EylemParamsSemasi.safeParse(p);
  if (!sonuc.success) throw new IpcHatasi('gecersiz_istek', 'Eylem parametreleri geçersiz');
  return sonuc.data.eylemId;
}

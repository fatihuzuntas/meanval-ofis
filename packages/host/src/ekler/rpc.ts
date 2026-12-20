import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { EkServisi } from './servis.js';

export function ekMetodunuKaydet(sunucu: IpcSunucusu, servis: EkServisi): void {
  sunucu.metotKaydet('ek.yukle', params => servis.yukle(params), { roller: ['ui'] });
}

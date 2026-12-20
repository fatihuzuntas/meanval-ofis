import { ekMetodunuKaydet } from '../ekler/rpc.js';
import type { EkServisi } from '../ekler/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';

export async function eklerKur(sunucu: IpcSunucusu, servis: EkServisi): Promise<void> {
  await servis.baslat(() => sunucu.kayitModu.acik);
  ekMetodunuKaydet(sunucu, servis);
}

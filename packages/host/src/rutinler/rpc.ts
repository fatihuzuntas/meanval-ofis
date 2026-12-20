// Rutin RPC kaydı: rutin.calistir | rutin.atla (telafi kartı kararı) ve rutin.liste.
import {
  RutinAtlaParamsSemasi, RutinCalistirParamsSemasi, RutinListeParamsSemasi, type Metod,
} from '@ofis/contracts';
import type { z } from 'zod';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { RutinServisi } from './servis.js';

function kaydet<T>(sunucu: IpcSunucusu, ad: Metod, sema: z.ZodType<T>, is: (p: T) => unknown): void {
  sunucu.metotKaydet(ad, (params) => {
    const p = sema.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return is(p.data);
  }, { roller: ['ui'] });
}

export function rutinMetotlariKaydet(sunucu: IpcSunucusu, servis: RutinServisi): void {
  kaydet(sunucu, 'rutin.calistir', RutinCalistirParamsSemasi, (p) => servis.calistir(p));
  kaydet(sunucu, 'rutin.atla', RutinAtlaParamsSemasi, (p) => servis.atla(p));
  kaydet(sunucu, 'rutin.liste', RutinListeParamsSemasi, () => servis.liste());
}

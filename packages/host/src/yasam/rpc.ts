import {
  IpucuYanitlaParamsSemasi, ProjeDurumDegistirParamsSemasi, ProjePanoParamsSemasi,
  ProjeUzlastirmaParamsSemasi, ProjeYolAyarlaParamsSemasi,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { YasamServisi } from './servis.js';

function cozumle<T>(sema: z.ZodType<T>, p: unknown): T {
  const s = sema.safeParse(p);
  if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
  return s.data;
}

export function yasamMetotlariKaydet(sunucu: IpcSunucusu, servis: YasamServisi): void {
  sunucu.metotKaydet('proje.pano', async p => {
    cozumle(ProjePanoParamsSemasi, p);
    const sonuc = await servis.pano(sunucu.kayitModu.acik);
    return sunucu.kayitModu.acik && !sonuc.gizli ? servis.pano(true) : sonuc;
  });
  sunucu.metotKaydet('proje.uzlastirma', p => {
    cozumle(ProjeUzlastirmaParamsSemasi, p);
    const acikBas = sunucu.kayitModu.acik;
    return servis.uzlastirma(() => acikBas || sunucu.kayitModu.acik);
  });
  sunucu.metotKaydet('proje.durumDegistir', p => servis.durumDegistir(cozumle(ProjeDurumDegistirParamsSemasi, p)));
  sunucu.metotKaydet('proje.yolAyarla', async p => {
    const sonuc = await servis.yolAyarla(cozumle(ProjeYolAyarlaParamsSemasi, p));
    return sunucu.kayitModu.acik ? { ...sonuc, yol: null } : sonuc;
  });
  sunucu.metotKaydet('ipucu.yanitla', p => servis.ipucuYanitla(cozumle(IpucuYanitlaParamsSemasi, p)));
}

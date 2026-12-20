// Orkestrasyon RPC kaydı: gorev.olustur|iptal|devamEt|yanitla|yonlendir|mesaj, kosu.devam|hariciYap,
// calisan.hesapAta, hesap.yokla. Renderer yalnız kimlik/metin gönderir; sonuçlar SONUC_SOZLESMELERI ile doğrulanır.
import type { z } from 'zod';
import {
  CalisanHesapAtaParamsSemasi, GorevDevamEtParamsSemasi, GorevIptalParamsSemasi, GorevOlusturParamsSemasi,
  GorevMesajParamsSemasi, GorevYanitlaParamsSemasi, GorevYonlendirParamsSemasi,
  HesapYoklaParamsSemasi, KosuDevamParamsSemasi, KosuHariciYapParamsSemasi, type Metod,
} from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { OrkestraServisi } from './servis.js';

function kaydet<T>(sunucu: IpcSunucusu, ad: Metod, sema: z.ZodType<T>, is: (p: T) => unknown): void {
  sunucu.metotKaydet(ad, (params) => {
    const p = sema.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return is(p.data);
  }, { roller: ['ui'] });
}

export function orkestraMetotlariKaydet(sunucu: IpcSunucusu, servis: OrkestraServisi): void {
  kaydet(sunucu, 'gorev.olustur', GorevOlusturParamsSemasi, (p) => servis.olustur(p, { kokeni: 'ui' }));
  kaydet(sunucu, 'gorev.iptal', GorevIptalParamsSemasi, (p) => servis.iptal(p));
  kaydet(sunucu, 'gorev.devamEt', GorevDevamEtParamsSemasi, (p) => servis.devamEt(p));
  kaydet(sunucu, 'gorev.yanitla', GorevYanitlaParamsSemasi, (p) => servis.yanitla(p));
  kaydet(sunucu, 'gorev.yonlendir', GorevYonlendirParamsSemasi, (p) => servis.yonlendir(p));
  kaydet(sunucu, 'gorev.mesaj', GorevMesajParamsSemasi, (p) => servis.mesaj(p));
  kaydet(sunucu, 'kosu.devam', KosuDevamParamsSemasi, (p) => servis.kosuDevam(p));
  kaydet(sunucu, 'kosu.hariciYap', KosuHariciYapParamsSemasi, (p) => servis.hariciYap(p));
  kaydet(sunucu, 'calisan.hesapAta', CalisanHesapAtaParamsSemasi, (p) => servis.hesapAta(p));
  kaydet(sunucu, 'hesap.yokla', HesapYoklaParamsSemasi, (p) => servis.hesapYokla(p));
}

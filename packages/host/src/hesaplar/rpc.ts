// Hesap RPC kaydı (plan §3.6, §9.1): hesap.ekle, hesap.kaldir ve Hesaplar ekranı için hesap.liste,
// hesap.etiketDuzenle, hesap.baglantiTest. `hesap.yokla` orkestrasyon/rpc.ts'te kayıtlıdır (kota görünümü).
// Ekran metotları kayıt modunda reddedilir: kayıt modu sözlüğü hesap etiketini bilmez, sunum maskeleyemez.
import type { z } from 'zod';
import {
  HesapBaglantiTestParamsSemasi, HesapEkleParamsSemasi, HesapEtiketDuzenleParamsSemasi, HesapKaldirParamsSemasi,
  HesapKayitListesiParamsSemasi, type Metod,
} from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { HesapServisi } from './servis.js';

function kaydet<T>(
  sunucu: IpcSunucusu, ad: Metod, sema: z.ZodType<T>, is: (p: T) => unknown, kayitModundaKapali = false,
): void {
  sunucu.metotKaydet(ad, (params) => {
    if (kayitModundaKapali && sunucu.kayitModu.acik) {
      throw new IpcHatasi('kayit_modu', 'Kayıt modunda hesap etiketi ve bağlantı testi kapalı');
    }
    const p = sema.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return is(p.data);
  }, { roller: ['ui'] });
}

export function hesapMetotlariKaydet(sunucu: IpcSunucusu, servis: HesapServisi): void {
  kaydet(sunucu, 'hesap.ekle', HesapEkleParamsSemasi, (p) => servis.ekle(p));
  kaydet(sunucu, 'hesap.kaldir', HesapKaldirParamsSemasi, (p) => servis.kaldir(p));
  kaydet(sunucu, 'hesap.liste', HesapKayitListesiParamsSemasi, () => servis.liste(), true);
  kaydet(sunucu, 'hesap.etiketDuzenle', HesapEtiketDuzenleParamsSemasi, (p) => servis.etiketDuzenle(p), true);
  kaydet(sunucu, 'hesap.baglantiTest', HesapBaglantiTestParamsSemasi, (p) => servis.baglantiTest(p), true);
}

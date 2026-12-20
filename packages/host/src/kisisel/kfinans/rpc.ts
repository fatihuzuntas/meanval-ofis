import { KfinansDonemSemasi, KfinansIdSemasi, KfinansKaydetSemasi, KfinansRaporIstekSemasi, type Metod } from '@ofis/contracts';
import type { z } from 'zod';
import { IpcHatasi, type IpcSunucusu } from '../../ipc/sunucu.js';
import type { kfinansServisiKur } from './servis.js';

/**
 * Öneri 2: finans verisi hiçbir AI sağlayıcısına gitmez. Eski MK3 paylaşım yolu (önizle → izin →
 * tek çağrı → yanıt) kapalıdır; eski istemci ya da eski tek kullanımlık izinle çağrılsa da reddedilir.
 */
export const KAPALI_KFINANS_METOTLARI = ['kfinans.onizle', 'kfinans.izinVer', 'kfinans.sor', 'kfinans.yanit'] as const;
export const FINANS_YEREL_MESAJI = 'Kişisel finans yalnız yerel raporla cevaplanır; veri sağlayıcıya gönderilmez';

export function kfinansMetotlariKaydet(sunucu: IpcSunucusu, sec: { servis: ReturnType<typeof kfinansServisiKur> }): void {
  function kaydet<T>(metod: Metod, sema: z.ZodType<T>, islem: (p: T) => unknown) {
    sunucu.metotKaydet(metod, async params => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda kişisel finans kullanılamaz');
      const p = sema.safeParse(params);
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      const deger = await islem(p.data);
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modu değişti');
      return { sinif: 'finans', deger };
    }, { roller: ['ui'] });
  }
  kaydet('kfinans.liste', KfinansDonemSemasi, p => sec.servis.listele(p));
  kaydet('kfinans.toplam', KfinansDonemSemasi, p => sec.servis.toplam(p));
  kaydet('kfinans.rapor', KfinansRaporIstekSemasi, p => sec.servis.rapor(p.ay));
  kaydet('kfinans.kaydet', KfinansKaydetSemasi, p => sec.servis.kaydet(p));
  kaydet('kfinans.sil', KfinansIdSemasi, p => ({ silindi: sec.servis.sil(p.id) }));
  // Parametre, kasa ve izin tablosu okunmadan reddedilir.
  for (const metod of KAPALI_KFINANS_METOTLARI) {
    sunucu.metotKaydet(metod, () => { throw new IpcHatasi('finans_yerel', FINANS_YEREL_MESAJI); }, { roller: ['ui'] });
  }
}

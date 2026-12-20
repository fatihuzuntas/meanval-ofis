// İş Kabul RPC kaydı (M0, plan §20): intake.baslat/yanitla/onizle sonuçları contracts
// `SONUC_SOZLESMELERI` ile doğrulanır. `intake.kaydet` M1'e kadar açık hata döner. Sağlayıcı
// bağlanmamışsa (oturumlar yok) metotlar yine kayıtlıdır ve `saglayici_yok` döner.
import { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { IntakeOturumlari } from '../intake/oturum.js';
import { intakeIsleyicileri, type IntakeMetodAdi } from '../intake/rpc.js';
import { IpcHatasi } from './tipler.js';
import type { IpcSunucusu } from './sunucu.js';

const ADLAR: readonly IntakeMetodAdi[] = ['intake.baslat', 'intake.yanitla', 'intake.onizle', 'intake.sorular', 'intake.kaydet'];
// M0'da `intake.kaydet` başarı dönmez; sonucu hiçbir zaman sokete çıkmaz.
const KAYDET_SONUCU = { sema: z.never(), adIcermez: false } as const;

export function intakeMetotlariKaydet(sunucu: IpcSunucusu, kayitModu: KayitModu, oturumlar?: IntakeOturumlari): void {
  const isleyiciler = oturumlar === undefined ? undefined : intakeIsleyicileri({ oturumlar, kayitModu });
  for (const ad of ADLAR) {
    const isleyici = isleyiciler?.[ad];
    sunucu.metotKaydet(
      ad,
      isleyici ??
        (() => {
          throw new IpcHatasi('saglayici_yok', 'İş Kabul sağlayıcısı bağlı değil');
        }),
      ad === 'intake.kaydet' ? { sonuc: KAYDET_SONUCU } : {},
    );
  }
}

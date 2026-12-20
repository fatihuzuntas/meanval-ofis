// Masaüstü onay kartı RPC'leri (M13 `/çalıştır`): bekleyen uzaktan istekleri listeler, onaylar ya da reddeder.
// Sonuç şemaları ve kayıt modu sunumu contracts `SONUC_SOZLESMELERI`'nden gelir.
import { UzaktanIstekKararParamsSemasi, UzaktanIstekListeParamsSemasi } from '@ofis/contracts';
import type { CalistirServisi } from '../calistir/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { uzaktanIstekKarar } from './uzaktanIstekler.js';

export function uzaktanIstekMetotlariKaydet(
  sunucu: IpcSunucusu, servis: Pick<CalistirServisi, 'uzaktanIstekler' | 'uzaktanHazirlik' | 'baslat'>,
): void {
  sunucu.metotKaydet('calistir.uzaktanListe', (p) => {
    if (!UzaktanIstekListeParamsSemasi.safeParse(p ?? {}).success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return { istekler: servis.uzaktanIstekler.liste() };
  });
  sunucu.metotKaydet('calistir.uzaktanKarar', (p) => {
    const s = UzaktanIstekKararParamsSemasi.safeParse(p);
    if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return uzaktanIstekKarar(servis.uzaktanIstekler, servis, s.data, sunucu.kayitModu.acik);
  });
}

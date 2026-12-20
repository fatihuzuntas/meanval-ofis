// ÇALIŞTIR RPC metotları (plan §3.6, §5): sonuç şemaları contracts `SONUC_SOZLESMELERI`'nden gelir;
// kayıt modunda çıkış hattı `sunum()` uygular (adIcermez: false), log satırları önce `redact()`'tan geçer.
import {
  CalistirBaslatParamsSemasi, CalistirComposePortlariParamsSemasi, CalistirLogParamsSemasi, CalistirProcParamsSemasi, CalistirProfillerParamsSemasi,
  RepoKlonlaCalistirParamsSemasi,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { SaglayiciKomutuHatasi } from './komut.js';
import type { CalistirServisi } from './servis.js';
import { CalistirHatasi } from './yonetici.js';

function cozumle<T>(sema: z.ZodType<T>, p: unknown): T {
  const s = sema.safeParse(p);
  if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
  return s.data;
}

/** Servis hatalarını sabit kodlu IPC hatasına çevirir (ham mesaj/yol sızmaz). */
async function sar<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (hata) {
    if (hata instanceof IpcHatasi) throw hata;
    if (hata instanceof CalistirHatasi) throw new IpcHatasi(`calistir_${hata.kod}`, hata.message);
    if (hata instanceof SaglayiciKomutuHatasi) throw new IpcHatasi('calistir_saglayici_yasak', hata.message);
    throw new IpcHatasi('calistir_hata', 'ÇALIŞTIR işlemi başarısız');
  }
}

export function calistirMetotlariKaydet(sunucu: IpcSunucusu, servis: CalistirServisi): void {
  sunucu.metotKaydet('calistir.profiller', p => sar(() => {
    const { projeId, yenidenAlgila } = cozumle(CalistirProfillerParamsSemasi, p);
    return servis.profiller(projeId, yenidenAlgila === true);
  }));
  sunucu.metotKaydet('calistir.baslat', p => sar(() => {
    const { projeId, profilId } = cozumle(CalistirBaslatParamsSemasi, p);
    return servis.baslat(projeId, profilId);
  }));
  sunucu.metotKaydet('calistir.durdur', p => sar(() => servis.durdur(cozumle(CalistirProcParamsSemasi, p).procId)));
  sunucu.metotKaydet('calistir.yenidenBaslat', p => sar(() => servis.yenidenBaslat(cozumle(CalistirProcParamsSemasi, p).procId)));
  sunucu.metotKaydet('calistir.log', p => sar(() => {
    const { procId, satir } = cozumle(CalistirLogParamsSemasi, p);
    return servis.log(procId, satir);
  }));
  sunucu.metotKaydet('calistir.composePortlari', p => sar(() =>
    servis.composePortlari(cozumle(CalistirComposePortlariParamsSemasi, p).procId)));
  sunucu.metotKaydet('repo.klonlaCalistir', p => sar(() => servis.klonlaCalistir(cozumle(RepoKlonlaCalistirParamsSemasi, p))));
}

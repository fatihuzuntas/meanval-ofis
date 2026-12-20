import { z } from 'zod';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OutboxDeposu } from './depo.js';

const Parametre = z.strictObject({ outboxId: z.uuid() });
const Sonuc = z.strictObject({ yenidenKuyrukta: z.boolean() });

export function outboxMetotlariKaydet(
  sunucu: IpcSunucusu, depo: OutboxDeposu, saat: () => number = Date.now, yazici?: Pick<OlayYazici, 'yaz'>,
): void {
  sunucu.metotKaydet('bildirim.yenidenDene', (params) => {
    const ayiklanan = Parametre.safeParse(params);
    if (!ayiklanan.success) throw new IpcHatasi('gecersiz_istek', 'Bildirim kimliği geçersiz');
    const simdi = saat();
    const yenidenKuyrukta = depo.yenidenDene(ayiklanan.data.outboxId, simdi);
    // Teslim sekmesi son olaya bakar: yeniden kuyruk olayı olmazsa satır "Başarısız" kalır (kusur 8).
    if (yenidenKuyrukta) yazici?.yaz({ type: 'notification.queued', ts: simdi, outboxId: ayiklanan.data.outboxId });
    return { yenidenKuyrukta };
  }, { sonuc: { sema: Sonuc, adIcermez: true } });
}

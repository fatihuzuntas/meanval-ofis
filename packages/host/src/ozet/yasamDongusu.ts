import type { FinansServisi } from '../finans/zamanlayici.js';
import type { VadeKasaKaynaklari } from '../finans/kayit.js';
import { vadeleriKuyrugaAl } from '../vade/kuyruk.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OutboxCalisani } from '../outbox/calisan.js';
import type { OutboxDeposu } from '../outbox/depo.js';
import type { OutboxPolitikasi } from '../outbox/politika.js';
import { zamanlayiciBaslat, type Tik } from '../zamanlayici/tik.js';
import { gunlukOzetKuyrugaAl } from './kuyruk.js';

interface BildirimDongusuSecenekleri {
  depo: OutboxDeposu;
  politika: OutboxPolitikasi;
  yazici: OlayYazici;
  calisan: OutboxCalisani;
  finansServisi?: Pick<FinansServisi, 'gorunumAl'>;
  kasaKaynak?: VadeKasaKaynaklari;
  vadePencereGun?: () => readonly number[] | undefined;
  /** `telegram.gunlukOzet` (İstanbul "SS:DD"); verilmezse 09:00. */
  ozetSaati?: () => string | undefined;
  saat?: () => number;
  uyanista?: () => void | Promise<void>;
  hata: () => void;
}

export function bildirimDongusuBaslat(sec: BildirimDongusuSecenekleri): () => Promise<void> {
  return zamanlayiciBaslat({
    ...(sec.saat === undefined ? {} : { saat: sec.saat }),
    hata: sec.hata,
    async tik({ simdi, acilis, uykudanDondu }: Tik) {
      if (acilis || uykudanDondu) await sec.uyanista?.();
      gunlukOzetKuyrugaAl(sec.depo, sec.politika, sec.yazici, simdi, sec.ozetSaati?.());
      vadeleriKuyrugaAl(sec, simdi);
      await sec.calisan.tik();
    },
  });
}

// Host yerel iki-ekran yardımcıları (Faz 5.3-5.4): görev/onay Mac bildirimi ve aktif koşuda uyanık tutma.
import type { OfisYaml } from '@ofis/contracts';
import { GorevBildirimi } from '../bildirim/gorevBildirimi.js';
import type { MacKanali } from '../bildirim/macKanali.js';
import type { Db } from '../db.js';
import type { IcDinleyiciKaynagi } from '../olayYazici.js';
import { UyanikTut, varsayilanUyanikBaslat, type UyanikBaslatici } from '../surec/uyanikTut.js';

export const UYANIK_DENETIM_ARALIGI_MS = 30_000;

export interface IkiEkranDikis {
  uyanikBaslat?: UyanikBaslatici;
  platform?: NodeJS.Platform;
  aralikMs?: number;
  pid?: number;
}

export interface IkiEkranKurulumu {
  db: Db;
  /** Host içi dinleyici: IPC abonesi sayılmaz (boşta kapanma ve abonelik sayısı etkilenmez). */
  yazici: IcDinleyiciKaynagi;
  macKanali: MacKanali;
  etkin: () => OfisYaml | null;
  log: (s: string) => void;
  saat?: () => number;
  etkinKabuk?: () => number;
  dikis?: IkiEkranDikis;
}

export interface IkiEkranServisi {
  baslat(): () => Promise<void>;
}

/** Olay aboneliği ve 30 sn uyanık tutma döngüsünü kurar; `baslat()` durdurucu döndürür. */
export function ikiEkranKur(k: IkiEkranKurulumu): IkiEkranServisi {
  const saat = k.saat ?? Date.now;
  const gorevBildirimi = new GorevBildirimi({
    mac: k.macKanali,
    etkin: k.etkin,
    db: k.db,
    saat,
    log: k.log,
  });
  const uyanik = new UyanikTut({
    db: k.db,
    etkin: k.etkin,
    pid: k.dikis?.pid ?? process.pid,
    platform: k.dikis?.platform ?? process.platform,
    baslat: k.dikis?.uyanikBaslat ?? varsayilanUyanikBaslat,
    log: k.log,
    ...(k.etkinKabuk === undefined ? {} : { etkinKabuk: k.etkinKabuk }),
  });

  return {
    baslat() {
      const birakAbone = k.yazici.dinle((o) => {
        gorevBildirimi.olay(o);
        if (o.type.startsWith('gorev.') || o.type.startsWith('adim.')) uyanik.denetle();
      });
      const aralik = setInterval(() => uyanik.denetle(), k.dikis?.aralikMs ?? UYANIK_DENETIM_ARALIGI_MS);
      aralik.unref();
      uyanik.denetle();
      let durdu = false;
      return async () => {
        if (durdu) return;
        durdu = true;
        birakAbone();
        clearInterval(aralik);
        uyanik.kapat();
      };
    },
  };
}

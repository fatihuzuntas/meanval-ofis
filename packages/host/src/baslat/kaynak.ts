// Kaynak izleyici kompozisyonu: KaynakIzleyici + `kaynak.durum` RPC + WAL checkpoint + kuyruk uyandırma.
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { KaynakIzleyici, kaynakMetotlariKaydet, type HamKaynakOlcumu } from '../kaynak/index.js';

export interface KaynakKurulumu {
  sunucu: IpcSunucusu;
  db: Pick<Db, 'walCheckpoint'>;
  veriDizini: string;
  log: (satir: string) => void;
  saat?: () => number;
  dikis?: { olc?: () => Promise<HamKaynakOlcumu>; aralikMs?: number };
}

export function kaynakKur(k: KaynakKurulumu): KaynakIzleyici {
  const izleyici = new KaynakIzleyici({
    veriDizini: k.veriDizini,
    walCheckpoint: () => k.db.walCheckpoint(),
    log: k.log,
    ...(k.saat === undefined ? {} : { saat: k.saat }),
    ...(k.dikis?.olc === undefined ? {} : { olc: k.dikis.olc }),
    ...(k.dikis?.aralikMs === undefined ? {} : { aralikMs: k.dikis.aralikMs }),
  });
  kaynakMetotlariKaydet(k.sunucu, izleyici);
  return izleyici;
}

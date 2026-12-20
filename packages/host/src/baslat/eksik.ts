// Eksikler kompozisyonu: yansımadan eksik alan listesi (`musteri.eksikler`) ve müşteri başına düzeltme kartı
// (`musteri.eksikKartAc`), alacak silme ve teklif düzeltme kartı (`musteri.eksikIslemAc`). Okuma ağsız; yazım Onay
// kutusu → `ledger:write` hattından gider.
import { EksikKartServisi, acikEksikKartlari } from '../eksik/kartAc.js';
import { EksikIslemServisi } from '../eksik/islemKartAc.js';
import { eksikIslemMetoduKaydet, eksikKartMetoduKaydet } from '../eksik/kartRpc.js';
import { eksikOkumaKaydet } from '../eksik/rpc.js';
import { EksikServisi } from '../eksik/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';
import type { Db } from '../db.js';

export interface EksikKurulumu {
  sunucu: IpcSunucusu;
  db: Db;
  musteri: MusteriDepo;
  oneri: OneriServisi;
  saat: () => number;
}

export function eksikKur(k: EksikKurulumu): void {
  eksikOkumaKaydet(k.sunucu, new EksikServisi({ depo: k.musteri, simdi: k.saat, acikKartlar: () => acikEksikKartlari(k.db) }));
  eksikKartMetoduKaydet(k.sunucu, new EksikKartServisi(k.db, k.oneri, k.saat));
  eksikIslemMetoduKaydet(k.sunucu, new EksikIslemServisi(k.db, k.oneri, k.saat));
}

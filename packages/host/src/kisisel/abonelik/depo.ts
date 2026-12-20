import {
  FinansTarihSemasi, FaturaVerisiSemasi,
  type AbonelikBaglaParams, type AbonelikKaydetParams, type AbonelikOdendiParams, type AbonelikYazimSonucu,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../../db.js';
import type { FaturaBagi, KasaFaturaKaydi, VadeBirlestirSonucu } from '../../vade/birlestir.js';

export const FaturaSifreliVeriSemasi = FaturaVerisiSemasi.extend({ sabitGun: z.int().min(1).max(31) });
type FaturaSifreliVeri = z.infer<typeof FaturaSifreliVeriSemasi>;

export interface AbonelikDeposu {
  faturalar(): KasaFaturaKaydi[];
  baglar(): FaturaBagi[];
  donemleriYaz(donemler: VadeBirlestirSonucu['yetkiliDonemler']): void;
  kaydet(girdi: AbonelikKaydetParams): AbonelikYazimSonucu;
  sil(id: string): AbonelikYazimSonucu;
  odendi(girdi: AbonelikOdendiParams, simdi: number): AbonelikYazimSonucu;
  bagla(girdi: AbonelikBaglaParams): AbonelikYazimSonucu;
}

export class AbonelikHatasi extends Error {
  constructor(readonly kod: 'fatura_yok' | 'donem_degisti' | 'vade_siniri') {
    super({
      fatura_yok: 'Abonelik bulunamadı',
      donem_degisti: 'Aboneliğin açık vade dönemi değişti',
      vade_siniri: 'Sonraki vade desteklenen tarih aralığının dışında',
    }[kod]);
  }
}

export function yazimSonucu(id: string, kurum: string): AbonelikYazimSonucu {
  return { sinif: kurum === 'kisisel' ? 'ozel' : 'is', deger: { id } };
}

export function sifreliVeri(g: AbonelikKaydetParams, eski?: { gorunum: KasaFaturaKaydi; sabitGun: number }): FaturaSifreliVeri {
  const { etiket, tutarKurus, paraBirimi, saglayici, fqdn } = g;
  const sabitGun = eski?.gorunum.nextDue === g.vade && eski.gorunum.cycle === g.dongu ? eski.sabitGun : Number(g.vade.slice(-2));
  return { etiket, tutarKurus, paraBirimi, saglayici, fqdn, sabitGun };
}

export function sonraki(vade: string, dongu: AbonelikKaydetParams['dongu'], sabitGun: number): string {
  if (dongu === 'tek') return vade;
  const yil = Number(vade.slice(0, 4));
  const ay = Number(vade.slice(5, 7)) - 1 + (dongu === 'aylik' ? 1 : 12);
  const sonGun = new Date(Date.UTC(yil, ay + 1, 0)).getUTCDate();
  const tarih = new Date(Date.UTC(yil, ay, Math.min(sonGun, sabitGun))).toISOString().slice(0, 10);
  if (!FinansTarihSemasi.safeParse(tarih).success) throw new AbonelikHatasi('vade_siniri');
  return tarih;
}

export const BILL_SEMASI = `
  CREATE TABLE bill(id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN('domain','sunucu','yazilim','ev','diger')),
    cycle TEXT NOT NULL CHECK(cycle IN('aylik','yillik','tek')), next_due TEXT NOT NULL,
    auto_pay INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL, veri_enc BLOB NOT NULL);
  CREATE TABLE bill_occurrence(bill_id TEXT NOT NULL REFERENCES bill(id), due_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN('bekliyor','odendi','iptal')), paid_at INTEGER,
    PRIMARY KEY(bill_id, due_date));
  CREATE TABLE bill_link(bill_id TEXT NOT NULL REFERENCES bill(id), kaynak TEXT NOT NULL,
    kaynak_id TEXT NOT NULL, iliski TEXT NOT NULL CHECK(iliski IN('ayni','iliskili')),
    onay TEXT NOT NULL CHECK(onay IN('oneri','onayli','ret')), PRIMARY KEY(bill_id, kaynak, kaynak_id));
`;

export const FATURA_OKU = `
  SELECT b.id, b.org_id AS orgId, b.kind, b.cycle, b.next_due AS nextDue, b.auto_pay AS autoPay,
    b.active, b.veri_enc, COALESCE(o.status, 'bekliyor') AS olayDurumu
  FROM bill b LEFT JOIN bill_occurrence o ON o.bill_id = b.id AND o.due_date = b.next_due`;

export const FATURA_YAZ = `
  INSERT INTO bill(id, org_id, kind, cycle, next_due, auto_pay, active, veri_enc) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET org_id = excluded.org_id, kind = excluded.kind, cycle = excluded.cycle,
    next_due = excluded.next_due, auto_pay = excluded.auto_pay, active = excluded.active, veri_enc = excluded.veri_enc`;

export const FATURA_ODE = `
  INSERT INTO bill_occurrence(bill_id, due_date, status, paid_at) VALUES(?, ?, 'odendi', ?)
  ON CONFLICT(bill_id, due_date) DO UPDATE SET status = excluded.status, paid_at = excluded.paid_at`;

export const BAGI_YAZ = `
  INSERT INTO bill_link(bill_id, kaynak, kaynak_id, iliski, onay) VALUES(?, ?, ?, ?, ?)
  ON CONFLICT(bill_id, kaynak, kaynak_id) DO UPDATE SET iliski = excluded.iliski, onay = excluded.onay`;

export function baglariOku(db: Db, donemSutunlariVar: boolean): FaturaBagi[] {
  const donemler = donemSutunlariVar ? 'l.yerel_donem, l.yetkili_donem' : 'NULL AS yerel_donem, NULL AS yetkili_donem';
  const sorgu = `SELECT l.bill_id AS billId, l.kaynak, l.kaynak_id AS kaynakId, l.iliski, l.onay, ${donemler}
    FROM bill_link l JOIN bill b ON b.id = l.bill_id WHERE b.active = 1 ORDER BY l.bill_id, l.kaynak, l.kaynak_id`;
  return db.all<FaturaBagi & { yerel_donem: string | null; yetkili_donem: string | null }>(sorgu)
    .map(({ yerel_donem, yetkili_donem, ...bag }) => yerel_donem === null || yetkili_donem === null ? bag
      : { ...bag, sonDonem: { yerel: yerel_donem, yetkili: yetkili_donem } });
}

export function bagDonemleriniYaz(db: Db, donemler: VadeBirlestirSonucu['yetkiliDonemler']): void {
  db.tx(() => {
    for (const { billId, kaynak, kaynakId, sonDonem } of donemler) {
      db.run(`UPDATE bill_link SET yerel_donem = ?, yetkili_donem = ?
        WHERE bill_id = ? AND kaynak = ? AND kaynak_id = ? AND iliski = 'ayni' AND onay = 'onayli'`,
      sonDonem.yerel, sonDonem.yetkili, billId, kaynak, kaynakId);
    }
  });
}

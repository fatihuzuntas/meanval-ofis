import { randomUUID } from 'node:crypto';
import {
  KfinansAySemasi, KfinansDonemSemasi, KfinansKaydetSemasi, KfinansVeriSemasi, type KfinansDonem, type KfinansRapor, type KfinansVeri,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { Db } from '../../db.js';
import { ayDonemi, kfinansRaporuUret, oncekiAy } from './rapor.js';

export interface KfinansKasaBaglantisi {
  db: Db;
  sifrele(tablo: 'ledger_entry' | 'finance_answer', id: string, veri: unknown): Uint8Array;
  coz<T>(tablo: 'ledger_entry' | 'finance_answer', id: string, veri: Uint8Array, sema: z.ZodType<T>): T;
}

export function kfinansServisiKur(kasaAl: () => KfinansKasaBaglantisi) {
  function listele(donem: KfinansDonem) {
    const p = KfinansDonemSemasi.parse(donem);
    const { db, coz } = kasaAl();
    return db.all<{ id: string; entry_date: string; veri_enc: Uint8Array }>(
      'SELECT id, entry_date, veri_enc FROM ledger_entry WHERE entry_date BETWEEN ? AND ? ORDER BY entry_date, id',
      p.baslangic, p.bitis,
    ).map(s => ({ id: s.id, tarih: s.entry_date, ...coz('ledger_entry', s.id, s.veri_enc, KfinansVeriSemasi) }));
  }
  function toplam(donem: KfinansDonem) {
    const toplamlar = new Map<KfinansVeri['paraBirimi'], { gelir: number; gider: number }>();
    for (const satir of listele(donem)) {
      const t = toplamlar.get(satir.paraBirimi) ?? { gelir: 0, gider: 0 };
      t[satir.yon] += satir.tutarKurus;
      if (!Number.isSafeInteger(t[satir.yon])) throw new Error('Toplam güvenli sayı sınırını aşıyor');
      toplamlar.set(satir.paraBirimi, t);
    }
    return [...toplamlar].map(([paraBirimi, tutar]) => ({ paraBirimi, ...tutar }));
  }
  return {
    kaydet(girdi: unknown) {
      const { id = randomUUID(), tarih, ...veri } = KfinansKaydetSemasi.parse(girdi);
      const { db, sifrele } = kasaAl();
      db.run(`INSERT INTO ledger_entry(id, entry_date, veri_enc) VALUES(?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET entry_date=excluded.entry_date, veri_enc=excluded.veri_enc`,
      id, tarih, sifrele('ledger_entry', id, veri));
      return { id };
    },
    sil(id: string) { return kasaAl().db.run('DELETE FROM ledger_entry WHERE id = ?', id).changes === 1; },
    listele,
    toplam,
    /** Yerel rapor: bu ay ve önceki ay aynı kasadan, aynı toplam hesabıyla. */
    rapor(ay: string): KfinansRapor {
      const a = KfinansAySemasi.parse(ay);
      const bu = ayDonemi(a);
      const once = ayDonemi(oncekiAy(a));
      return kfinansRaporuUret({ ay: a, satirlar: listele(bu), oncekiSatirlar: listele(once),
        toplam: toplam(bu), oncekiToplam: toplam(once) });
    },
  };
}

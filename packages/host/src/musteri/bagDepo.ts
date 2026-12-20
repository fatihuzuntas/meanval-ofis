// Müşteri bağı deposu (göç 018 `musteri_bagi`). Yalnız yerel; aynı (müşteri, tür, değer) bir kez bulunur.
import type { MusteriBagiDurumu, MusteriBagiTuru } from '@ofis/contracts';
import type { Db } from '../db.js';

export interface BagSatiri {
  id: number;
  musteri_id: string;
  tur: MusteriBagiTuru;
  deger: string;
  durum: MusteriBagiDurumu;
  kaynak: string;
  kanit_json: string;
  olusturma_at: number;
  karar_at: number | null;
}

export interface BagGirdisi {
  musteriId: string;
  tur: MusteriBagiTuru;
  deger: string;
  durum: MusteriBagiDurumu;
  kaynak: string;
  kanit?: Readonly<Record<string, unknown>>;
}

export class BagDepo {
  constructor(readonly db: Db) {}

  liste(musteriId: string): BagSatiri[] {
    return this.db.all<BagSatiri>('SELECT * FROM musteri_bagi WHERE musteri_id = ? ORDER BY tur, deger, id', musteriId);
  }

  /** Tüm bağlar (öneri sinyalleri için; yalnız yerel tablo). */
  hepsi(): BagSatiri[] {
    return this.db.all<BagSatiri>('SELECT * FROM musteri_bagi ORDER BY id');
  }

  al(id: number): BagSatiri | null {
    return this.db.get<BagSatiri>('SELECT * FROM musteri_bagi WHERE id = ?', id) ?? null;
  }

  bul(musteriId: string, tur: MusteriBagiTuru, deger: string): BagSatiri | null {
    return this.db.get<BagSatiri>(
      'SELECT * FROM musteri_bagi WHERE musteri_id = ? AND tur = ? AND deger = ?', musteriId, tur, deger,
    ) ?? null;
  }

  /** Aynı bağ varsa null (yinelenen yok). */
  ekle(g: BagGirdisi, simdi: number): BagSatiri | null {
    const sonuc = this.db.run(
      `INSERT INTO musteri_bagi(musteri_id, tur, deger, durum, kaynak, kanit_json, olusturma_at, karar_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(musteri_id, tur, deger) DO NOTHING`,
      g.musteriId, g.tur, g.deger, g.durum, g.kaynak, JSON.stringify(g.kanit ?? {}), simdi,
      g.durum === 'oneri' ? null : simdi,
    );
    return sonuc.changes === 0 ? null : this.al(Number(sonuc.lastInsertRowid));
  }

  karar(id: number, durum: 'onayli' | 'red', simdi: number): BagSatiri | null {
    this.db.run('UPDATE musteri_bagi SET durum = ?, karar_at = ? WHERE id = ?', durum, simdi, id);
    return this.al(id);
  }

  sil(id: number): boolean {
    return this.db.run('DELETE FROM musteri_bagi WHERE id = ?', id).changes > 0;
  }
}

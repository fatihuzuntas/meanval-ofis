// Müşterinin yalnız Ofis'teki bilgisi (göç 024): backend işareti (`musteri_yerel`) ve hizmetin ödeyecek etiketi
// (`hizmet_yerel`). Backend sırası: elle işaret → onaylı `panel` bağı (`var`) → bilinmiyor; `yok` hiçbir zaman
// çıkarılmaz. Ödeyecek etiketi kişi adıdır: loga ve olay yüküne girmez.
import type { BackendDurumu, BackendKaynagi } from '@ofis/contracts';
import type { Db } from '../db.js';

export interface BackendBilgisi { backend: BackendDurumu; kaynak: BackendKaynagi }

export class MusteriYerelDepo {
  constructor(readonly db: Db) {}

  backendBul(musteriId: string): BackendBilgisi {
    const elle = this.db.get<{ backend: 'var' | 'yok' }>('SELECT backend FROM musteri_yerel WHERE musteri_id = ?', musteriId);
    if (elle !== undefined) return { backend: elle.backend, kaynak: 'elle' };
    const panel = this.db.get("SELECT 1 AS var FROM musteri_bagi WHERE musteri_id = ? AND tur = 'panel' AND durum = 'onayli' LIMIT 1",
      musteriId);
    return panel === undefined ? { backend: 'bilinmiyor', kaynak: 'yok' } : { backend: 'var', kaynak: 'bag' };
  }

  /** `bilinmiyor`: elle işaret silinir (panel bağı varsa yine `var` görünür). */
  backendYaz(musteriId: string, backend: BackendDurumu, simdi: number): void {
    if (backend === 'bilinmiyor') {
      this.db.run('DELETE FROM musteri_yerel WHERE musteri_id = ?', musteriId);
      return;
    }
    this.db.run(`INSERT INTO musteri_yerel(musteri_id, backend, guncelleme_at) VALUES (?, ?, ?)
      ON CONFLICT(musteri_id) DO UPDATE SET backend = excluded.backend, guncelleme_at = excluded.guncelleme_at`, musteriId, backend, simdi);
  }

  /** Müşterinin hizmetlerindeki ödeyecek etiketleri (hizmet kimliğine göre sıralı). */
  odeyecekler(musteriId: string): { hizmetId: string; etiket: string }[] {
    return this.db.all<{ hizmetId: string; etiket: string }>(`SELECT y.hizmet_id AS hizmetId, y.odeyecek AS etiket FROM hizmet_yerel y
      JOIN hizmet_yansima h ON h.id = y.hizmet_id WHERE h.musteri_id = ? ORDER BY y.hizmet_id`, musteriId);
  }

  /** Ödeyecek etiketi olan bütün hizmetler (bakım ve vade adımları için yalnız kimlik). */
  odeyecekliHizmetler(): Set<string> {
    return new Set(this.db.all<{ hizmet_id: string }>('SELECT hizmet_id FROM hizmet_yerel').map((s) => s.hizmet_id));
  }

  /** null: etiket silinir. */
  odeyecekYaz(hizmetId: string, etiket: string | null, simdi: number): void {
    if (etiket === null) {
      this.db.run('DELETE FROM hizmet_yerel WHERE hizmet_id = ?', hizmetId);
      return;
    }
    this.db.run(`INSERT INTO hizmet_yerel(hizmet_id, odeyecek, guncelleme_at) VALUES (?, ?, ?)
      ON CONFLICT(hizmet_id) DO UPDATE SET odeyecek = excluded.odeyecek, guncelleme_at = excluded.guncelleme_at`, hizmetId, etiket, simdi);
  }
}

import { BakimOneriTuruSemasi } from '@ofis/contracts';
import type { Db } from '../db.js';
import { BAKIM_ACILIYET, type KartTaslagi, type OneriDepo } from '../oneri/depo.js';
import type { HazirIstek } from '../oneri/istekler.js';
import type { FiyatKarari } from './plan.js';

interface TaramaIzi { son_tarama_gunu: string | null; son_tarama_at: number | null; son_nesil: number | null }

export class BakimDepo {
  constructor(private readonly db: Db, private readonly oneri: OneriDepo) {}

  taramaIzi(): TaramaIzi {
    return this.db.get<TaramaIzi>('SELECT * FROM bekci_durumu WHERE id = 1')
      ?? { son_tarama_gunu: null, son_tarama_at: null, son_nesil: null };
  }

  fiyatKararlari(): FiyatKarari[] {
    return this.db.all<FiyatKarari>('SELECT * FROM bakim_donem_karari');
  }

  fiyatYaz(id: number, istek: Extract<HazirIstek, { tur: 'fiyat' }>, simdi: number): void {
    const g = istek.govde;
    this.db.run(`INSERT INTO bakim_donem_karari(hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi,
      fiyat_kaynagi, onay_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(hizmet_id, donem_bitis) DO UPDATE SET
      donem_baslangic = excluded.donem_baslangic, fiyat_kurus = excluded.fiyat_kurus, para_birimi = excluded.para_birimi,
      fiyat_kaynagi = excluded.fiyat_kaynagi, onay_at = excluded.onay_at`,
    istek.hizmetId, g.donemBaslangic, g.donemBitis, g.tutar, g.paraBirimi, g.kaynak, simdi);
    this.db.run("UPDATE musteri_oneri SET durum = 'uygulandi', guncelleme_at = ?, karar_at = ? WHERE id = ?", simdi, simdi, id);
  }

  enAcilOneriId(): number | null {
    return this.db.get<{ id: number }>(`
      SELECT id FROM musteri_oneri WHERE tur IN ('yillik_ucret_ihlali', 'yenileme_taslagi', 'tahsilat', 'fiyat')
        AND durum IN ('acik', 'onay_bekliyor')
      ORDER BY ${BAKIM_ACILIYET},
        COALESCE(json_extract(veri_json, '$.donemBaslangic'), ''), id LIMIT 1`)?.id ?? null;
  }

  tara(kartlar: readonly KartTaslagi[], bugun: string, simdi: number, nesil: number): { acilanAdet: number; kapananAdet: number } {
    return this.db.tx(() => {
      const taslaklar = new Map(kartlar.map((k) => [k.dedupeKey, k]));
      let kapananAdet = 0;
      let acilanAdet = 0;
      for (const tur of BakimOneriTuruSemasi.options) {
        for (const s of this.oneri.bekleyenler(tur)) {
          if (!taslaklar.has(s.dedupe_key)) {
            this.oneri.gecersizYap(s, simdi);
            kapananAdet += 1;
          }
        }
      }
      for (const t of kartlar) {
        if (this.oneri.ekle(t, simdi)) acilanAdet += 1;
        else if (this.#guncelle(t, bugun, simdi)) acilanAdet += 1;
      }
      this.db.run(`INSERT INTO bekci_durumu(id, son_tarama_gunu, son_tarama_at, son_nesil) VALUES (1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET son_tarama_gunu = excluded.son_tarama_gunu, son_tarama_at = excluded.son_tarama_at,
        son_nesil = excluded.son_nesil`, bugun, simdi, nesil);
      return { acilanAdet, kapananAdet };
    });
  }

  #guncelle(t: KartTaslagi, bugun: string, simdi: number): boolean {
    const veri = JSON.stringify(t.veri);
    // Uygulanmış kartın koşulu, yazımdan sonra çekilen kesitte sürüyorsa (giderilmedi ya da yeniden doğdu)
    // kart döner. Uygulanmış erteleme sona erdiğinde, bölmede ise yeni revizyon gelince de döner.
    const acilan = this.db.run(`
      UPDATE musteri_oneri SET durum = 'acik', veri_json = ?, kanit_ozeti = ?, hizmet_id = ?, varlik = ?, guncelleme_at = ?,
        karar_at = NULL, sonuc_json = NULL, approval_id = NULL, onizleme_hash = NULL, mutation_key = NULL
      WHERE dedupe_key = ? AND durum = 'uygulandi' AND (
        karar_at < (SELECT cekildi_at FROM yansima_durumu WHERE id = 1)
        OR (json_extract(sonuc_json, '$.istek.tur') = 'erteleme' AND (
          json_extract(sonuc_json, '$.istek.govde.customer.set.annual_fee_deferral.until') < ?
          OR EXISTS (SELECT 1 FROM musteri_yansima WHERE id = ? AND revizyon > json_extract(
            musteri_oneri.sonuc_json, '$.makbuz.result.customer.revision'))
        )) OR (json_extract(sonuc_json, '$.istek.tur') = 'bol'
          AND EXISTS (SELECT 1 FROM odeme_yansima WHERE id = ? AND revizyon >= json_extract(
            musteri_oneri.sonuc_json, '$.makbuz.result.payment.revision')))
      )`, veri, t.kanitOzeti, t.hizmetId, t.varlik, simdi, t.dedupeKey, bugun, t.musteriId,
    t.veri.tur === 'tahsilat' ? t.veri.odemeId : null);
    if (acilan.changes > 0) return true;
    this.db.run(`UPDATE musteri_oneri SET veri_json = ?, kanit_ozeti = ?, hizmet_id = ?, varlik = ?, guncelleme_at = ?
      WHERE dedupe_key = ? AND durum IN ('acik', 'onay_bekliyor')
        AND (veri_json <> ? OR kanit_ozeti <> ? OR hizmet_id IS NOT ? OR varlik IS NOT ?)`,
    veri, t.kanitOzeti, t.hizmetId, t.varlik, simdi, t.dedupeKey, veri, t.kanitOzeti, t.hizmetId, t.varlik);
    return false;
  }
}

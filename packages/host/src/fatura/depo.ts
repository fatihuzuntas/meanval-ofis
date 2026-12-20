// Fatura kartı deposu (göç 022): tarama izi ve kart başlangıç günü (`fatura_durumu`), elle açılan alacaklar
// (`fatura_elle_kart`) ve kart uzlaştırması (`BakimDepo.tara` deseni, yalnız fatura türleri). Göç 024: fatura
// varsayılanı (`fatura_ayari`, satır yoksa `gerekmez`) ve alacağın yerel "fatura gerekli" işareti (`odeme_yerel`).
import { FaturaOneriTuruSemasi, type FaturaVarsayilani } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { KartTaslagi, OneriDepo } from '../oneri/depo.js';
import { faturaVarsayilani, gerekliIsaretleri } from './isaret.js';

const Kayit = z.object({ id: z.string(), revision: z.int() });
/** Uygulanmış kartın `sonuc_json` makbuzundan yazılan kayıtların revizyonları (fazla alanlar atılır). */
const MakbuzIzi = z.object({
  makbuz: z.object({
    result: z.object({
      invoice: Kayit.optional(), payment: Kayit.optional(),
      payments: z.array(Kayit).optional(), released_payments: z.array(Kayit).optional(),
    }),
  }),
});

const TopluVeri = z.object({ odemeIdleri: z.array(z.string()) });

export interface FaturaTaramaIzi { kart_baslangic_gunu: string | null; son_tarama_gunu: string | null; son_nesil: number | null }

export class FaturaDepo {
  constructor(private readonly db: Db, private readonly oneri: OneriDepo) {}

  taramaIzi(): FaturaTaramaIzi {
    return this.db.get<FaturaTaramaIzi>('SELECT kart_baslangic_gunu, son_tarama_gunu, son_nesil FROM fatura_durumu WHERE id = 1')
      ?? { kart_baslangic_gunu: null, son_tarama_gunu: null, son_nesil: null };
  }

  /** Kart başlangıç günü bir kez yazılır; sonraki çağrılar ilk değeri döner. */
  baslangicGunu(bugun: string): string {
    this.db.run('INSERT INTO fatura_durumu(id, kart_baslangic_gunu) VALUES (1, ?) ON CONFLICT(id) DO NOTHING', bugun);
    return this.taramaIzi().kart_baslangic_gunu ?? bugun;
  }

  varsayilan(): FaturaVarsayilani {
    return faturaVarsayilani(this.db);
  }

  varsayilanYaz(v: FaturaVarsayilani, simdi: number): void {
    this.db.run(`INSERT INTO fatura_ayari(id, varsayilan, guncelleme_at) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET varsayilan = excluded.varsayilan, guncelleme_at = excluded.guncelleme_at`, v, simdi);
  }

  /** Alacak başına "fatura gerekli" işareti (elle ya da faturalı ek işten; `isaret.ts`). */
  gerekliIsaretler(): Map<string, boolean> {
    return gerekliIsaretleri(this.db);
  }

  /** Elle işaret; null: işaret silinir (varsayılana döner). Döner: önceki elle işaret. */
  gerekliYaz(odemeId: string, gerekli: boolean | null, simdi: number): boolean | null {
    const onceki = this.db.get<{ g: number }>('SELECT fatura_gerekli AS g FROM odeme_yerel WHERE odeme_id = ?', odemeId);
    if (gerekli === null) this.db.run('DELETE FROM odeme_yerel WHERE odeme_id = ?', odemeId);
    else {
      this.db.run(`INSERT INTO odeme_yerel(odeme_id, fatura_gerekli, guncelleme_at) VALUES (?, ?, ?)
        ON CONFLICT(odeme_id) DO UPDATE SET fatura_gerekli = excluded.fatura_gerekli, guncelleme_at = excluded.guncelleme_at`,
      odemeId, gerekli ? 1 : 0, simdi);
    }
    return onceki === undefined ? null : onceki.g === 1;
  }

  /** Makbuz bekleyen (`uygulaniyor`) toplu muafiyet kartlarının alacakları. */
  topluUcustakiler(): Set<string> {
    const sonuc = new Set<string>();
    for (const s of this.db.all<{ veri_json: string }>(
      "SELECT veri_json FROM musteri_oneri WHERE tur = 'fatura_toplu_muaf' AND durum = 'uygulaniyor'",
    )) {
      let ham: unknown;
      try {
        ham = JSON.parse(s.veri_json);
      } catch {
        continue;
      }
      for (const id of TopluVeri.safeParse(ham).data?.odemeIdleri ?? []) sonuc.add(id);
    }
    return sonuc;
  }

  elleOdemeler(): Set<string> {
    return new Set(this.db.all<{ odeme_id: string }>('SELECT odeme_id FROM fatura_elle_kart').map((s) => s.odeme_id));
  }

  elleEkle(odemeId: string, simdi: number): void {
    this.db.run('INSERT INTO fatura_elle_kart(odeme_id, acilma_at) VALUES (?, ?) ON CONFLICT(odeme_id) DO NOTHING', odemeId, simdi);
  }

  /** Elle açılan kartın eylemi başarıyla uygulandıysa elle kaydı tüketilir; yeni açılış yeni bir kayıt ister. */
  elleTuket(): void {
    this.db.run(`DELETE FROM fatura_elle_kart WHERE EXISTS (SELECT 1 FROM musteri_oneri m
      WHERE m.dedupe_key = 'fatura:alacak:' || fatura_elle_kart.odeme_id AND m.durum = 'uygulandi'
        AND m.karar_at >= fatura_elle_kart.acilma_at)`);
  }

  /** Kesit v4 değil (ör. v3'e dönüş): karar bekleyen fatura kartları kapanır; makbuz bekleyen yazımlar kalır. */
  bekleyenleriKapat(simdi: number): number {
    return this.db.tx(() => {
      let adet = 0;
      for (const tur of FaturaOneriTuruSemasi.options) {
        for (const s of this.oneri.bekleyenler(tur)) {
          this.oneri.gecersizYap(s, simdi);
          adet += 1;
        }
      }
      return adet;
    });
  }

  elleSil(odemeId: string): void {
    this.db.run('DELETE FROM fatura_elle_kart WHERE odeme_id = ?', odemeId);
  }

  oneriId(dedupeKey: string): number | null {
    return this.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE dedupe_key = ?', dedupeKey)?.id ?? null;
  }

  tara(kartlar: readonly KartTaslagi[], bugun: string, simdi: number, nesil: number): { acilanAdet: number; kapananAdet: number } {
    return this.db.tx(() => {
      const taslaklar = new Set(kartlar.map((k) => k.dedupeKey));
      let kapananAdet = 0;
      let acilanAdet = 0;
      for (const tur of FaturaOneriTuruSemasi.options) {
        for (const s of this.oneri.bekleyenler(tur)) {
          if (taslaklar.has(s.dedupe_key)) continue;
          this.oneri.gecersizYap(s, simdi);
          kapananAdet += 1;
        }
      }
      for (const t of kartlar) {
        if (this.oneri.ekle(t, simdi) || this.#guncelle(t, simdi)) acilanAdet += 1;
      }
      // Belgeye bağlanan alacağın elle kaydı artık gereksiz (iptal edilen fatura yeniden kendiliğinden kart açar).
      this.db.run(`DELETE FROM fatura_elle_kart WHERE odeme_id IN (
        SELECT id FROM odeme_yansima WHERE fatura_id IS NOT NULL OR silindi_at IS NOT NULL)`);
      this.db.run(`INSERT INTO fatura_durumu(id, kart_baslangic_gunu, son_tarama_gunu, son_nesil) VALUES (1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET son_tarama_gunu = excluded.son_tarama_gunu, son_nesil = excluded.son_nesil`,
      bugun, bugun, nesil);
      return { acilanAdet, kapananAdet };
    });
  }

  /**
   * Uygulanmış kartın koşulu, yazımdan sonra çekilen kesitte sürüyorsa kart döner; açık kartın verisi tazelenir.
   * Yazımdan önce başlamış geç bir çekim (`cekildi_at` karardan sonra, içerik eski) kartı açmasın diye makbuzdaki
   * her kaydın revizyonu yansımada görülmüş olmalı.
   */
  #guncelle(t: KartTaslagi, simdi: number): boolean {
    const veri = JSON.stringify(t.veri);
    const aday = this.db.get<{ id: number; sonuc_json: string | null }>(`SELECT id, sonuc_json FROM musteri_oneri
      WHERE dedupe_key = ? AND durum IN ('uygulandi', 'hata') AND karar_at < (SELECT cekildi_at FROM yansima_durumu WHERE id = 1)`,
    t.dedupeKey);
    const acilan = aday === undefined || !this.#makbuzYansidi(aday.sonuc_json) ? { changes: 0 } : this.db.run(`
      UPDATE musteri_oneri SET durum = 'acik', veri_json = ?, kanit_ozeti = ?, hizmet_id = ?, varlik = ?, guncelleme_at = ?,
        karar_at = NULL, sonuc_json = NULL, approval_id = NULL, onizleme_hash = NULL, mutation_key = NULL
      WHERE id = ?`,
    veri, t.kanitOzeti, t.hizmetId, t.varlik, simdi, aday.id);
    if (acilan.changes > 0) return true;
    this.db.run(`UPDATE musteri_oneri SET veri_json = ?, kanit_ozeti = ?, hizmet_id = ?, varlik = ?, guncelleme_at = ?
      WHERE dedupe_key = ? AND durum IN ('acik', 'onay_bekliyor')
        AND (veri_json <> ? OR kanit_ozeti <> ? OR hizmet_id IS NOT ? OR varlik IS NOT ?)`,
    veri, t.kanitOzeti, t.hizmetId, t.varlik, simdi, t.dedupeKey, veri, t.kanitOzeti, t.hizmetId, t.varlik);
    return false;
  }

  /** Makbuzsuz kart (kesin ret) yalnız zamana bakar; makbuzlu kartta her kayıt yansımada en az makbuz revizyonunda. */
  #makbuzYansidi(sonucJson: string | null): boolean {
    let ham: unknown;
    try {
      ham = sonucJson === null ? null : JSON.parse(sonucJson);
    } catch {
      return true;
    }
    const iz = MakbuzIzi.safeParse(ham);
    if (!iz.success) return true;
    const r = iz.data.makbuz.result;
    const kayitlar = [r.invoice, r.payment, ...(r.payments ?? []), ...(r.released_payments ?? [])]
      .filter((k): k is z.infer<typeof Kayit> => k !== undefined);
    return kayitlar.every((k) => {
      const satir = this.db.get<{ revizyon: number | null }>(`SELECT revizyon FROM fatura_yansima WHERE id = ?
        UNION ALL SELECT revizyon FROM odeme_yansima WHERE id = ? LIMIT 1`, k.id, k.id);
      return satir?.revizyon != null && satir.revizyon >= k.revision;
    });
  }
}

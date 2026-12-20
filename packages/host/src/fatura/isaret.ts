// Alacağın "fatura gerekli mi" kararı (göç 024): varsayılan (`fatura_ayari`, satır yoksa `gerekmez`), elle işaret
// (`odeme_yerel`) ve faturalı teklif kararı. Kuyruk, kart planı ve müşteri sayacı aynı kararı kullanır.
import type { FaturaVarsayilani } from '@ofis/contracts';
import type { Db } from '../db.js';

export function faturaVarsayilani(db: Db): FaturaVarsayilani {
  return db.get<{ varsayilan: FaturaVarsayilani }>('SELECT varsayilan FROM fatura_ayari WHERE id = 1')?.varsayilan ?? 'gerekmez';
}

/** Bölünme zincirinde en çok bu kadar üst parçaya bakılır (döngüye karşı da sınır). */
const BOLUNME_DERINLIGI = 32;

/**
 * Elle işaret önceliklidir; işaretsiz alacakta faturalı ek iş ve site kararları geçerlidir. Bölünen alacağın yeni
 * parçası (`bolunen_id`, kısmi tahsilat ya da bölme) kendi elle işareti yoksa üst parçanın elle işaretini devralır.
 */
export function gerekliIsaretleri(db: Db): Map<string, boolean> {
  const sonuc = new Map<string, boolean>();
  for (const s of db.all<{ odeme_id: string }>(`SELECT o.id AS odeme_id FROM odeme_yansima o
    JOIN teklif_yansima t ON t.id = o.teklif_id AND t.silindi_at IS NULL
    LEFT JOIN fiyat_karari k ON k.ref = t.fiyat_ref AND k.faturali = 1
    LEFT JOIN site_fiyat_karari s ON s.ref = t.fiyat_ref AND s.faturali = 1
    WHERE o.silindi_at IS NULL AND (k.ref IS NOT NULL OR s.ref IS NOT NULL)`)) sonuc.set(s.odeme_id, true);
  const elle = new Map<string, boolean>();
  for (const s of db.all<{ odeme_id: string; fatura_gerekli: number }>('SELECT odeme_id, fatura_gerekli FROM odeme_yerel')) {
    elle.set(s.odeme_id, s.fatura_gerekli === 1);
  }
  for (const [id, gerekli] of elle) sonuc.set(id, gerekli);
  if (elle.size === 0) return sonuc;
  const ust = new Map(db.all<{ id: string; bolunen_id: string }>(
    'SELECT id, bolunen_id FROM odeme_yansima WHERE bolunen_id IS NOT NULL AND silindi_at IS NULL',
  ).map((s) => [s.id, s.bolunen_id]));
  for (const id of ust.keys()) {
    if (elle.has(id)) continue;
    let u = ust.get(id);
    for (let i = 0; u !== undefined && i < BOLUNME_DERINLIGI; i += 1) {
      const isaret = elle.get(u);
      if (isaret !== undefined) {
        sonuc.set(id, isaret);
        break;
      }
      u = ust.get(u);
    }
  }
  return sonuc;
}

/** Belgesiz alacak için etkin karar: işaret, yoksa varsayılan. */
export function faturaGerekliMiKur(db: Db): (odemeId: string) => boolean {
  const varsayilan = faturaVarsayilani(db);
  const isaretler = gerekliIsaretleri(db);
  return (odemeId) => isaretler.get(odemeId) ?? varsayilan === 'gerekli';
}

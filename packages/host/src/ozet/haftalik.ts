// Haftalık değerlendirme: son 7 İstanbul gününü yalnız SQLite'tan derler (spawn ve model çağrısı yok).
// Yalnız `is` hassasiyetli görevler sayılır; `ozel`/`finans` görev, koşu ve artefakt hiçbir sayıya girmez.
import {
  HAFTALIK_LISTE_AZAMI, HAFTALIK_PROJE_AZAMI, type HaftalikBayrak, type HaftalikOzetSonucu, type HaftalikProje, type HaftalikRutin,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { istanbulGunu } from '../finans/tarih.js';
import { istanbulGunBasi } from '../kisisel/takvim/tipler.js';
import { gunEkle } from '../zamanlayici/gunluk.js';

/** Kayıt modunda dönen boş özet (rutin kimliği kullanıcı tanımlı addır). */
export const GIZLI_HAFTALIK: HaftalikOzetSonucu = {
  gizli: true, baslangic: 0, bitis: 0, gorevler: { biten: 0, hata: 0, iptal: 0 }, rutinler: [], artefakt: 0,
  maliyetUsd: null, maliyetiBilinmeyenKosu: 0, token: { giris: 0, cikis: 0 }, tokeniBilinmeyenKosu: 0, bayraklar: [],
};

/** Pencere: bugünden 6 gün önceki İstanbul gün başı (hariç) → şimdi (dahil). */
export function haftalikPencere(simdiMs: number): { baslangic: number; bitis: number } {
  return { baslangic: istanbulGunBasi(gunEkle(istanbulGunu(simdiMs), -6)), bitis: simdiMs };
}

function sayi(deger: number | bigint | null | undefined): number {
  return deger === null || deger === undefined ? 0 : Number(deger);
}

/**
 * Görevin kapanış anı: son `gorev.bitti|hata|iptal` olayı (koşusuz plan reddi dahil), yoksa son koşu bitişi,
 * o da yoksa oluşturulma. Yedekler olaydan önce olduğundan olaylar yalnız pencere içinden okunur.
 */
export function gorevSay(db: Db, baslangic: number, bitis: number): HaftalikOzetSonucu['gorevler'] {
  const satirlar = db.all<{ status: string; adet: number }>(`
    WITH olay AS (
      SELECT json_extract(payload, '$.gorevId') AS gorev_id, MAX(ts) AS ts FROM event
      WHERE type IN ('gorev.bitti','gorev.hata','gorev.iptal') AND ts > ? GROUP BY gorev_id
    ), kapanis AS (
      SELECT t.status, COALESCE(o.ts,
        (SELECT MAX(r.ended_at) FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id), t.created_at) AS an
      FROM task t LEFT JOIN olay o ON o.gorev_id = t.id
      WHERE t.sensitivity = 'is' AND t.status IN ('bitti','hata','iptal')
    )
    SELECT status, COUNT(*) AS adet FROM kapanis WHERE an > ? AND an <= ? GROUP BY status
  `, baslangic, baslangic, bitis);
  const adet = (d: string): number => sayi(satirlar.find((s) => s.status === d)?.adet);
  return { biten: adet('bitti'), hata: adet('hata'), iptal: adet('iptal') };
}

/**
 * Proje başına koşu adedi, süre, maliyet ve token toplamı: yalnız `is` görevi, proje kimliği ile geçerli
 * başlangıç/bitişi olan koşular (maliyet ve token da aynı koşulardan). Eşzamanlı koşular ayrı ayrı toplanır;
 * süreye göre azalan, eşitlikte proje kimliğine göre sıralı ilk 10. Ölçülemeyen koşu sıfır sayılmaz.
 */
function projeSay(db: Db, baslangic: number, bitis: number): HaftalikProje[] {
  return db.all<{
    projeId: string; kosu: number; sureMs: number; maliyet: number | null; bilinmeyen: number;
    giris: number; cikis: number; tokenBilinmeyen: number;
  }>(`
    SELECT s.project_id AS projeId, COUNT(*) AS kosu, SUM(r.ended_at - r.started_at) AS sureMs,
      SUM(r.cost_usd) AS maliyet, SUM(CASE WHEN r.cost_usd IS NULL THEN 1 ELSE 0 END) AS bilinmeyen,
      COALESCE(SUM(r.tok_in), 0) AS giris, COALESCE(SUM(r.tok_out), 0) AS cikis,
      SUM(CASE WHEN r.tok_in IS NULL OR r.tok_out IS NULL THEN 1 ELSE 0 END) AS tokenBilinmeyen
    FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id
    WHERE t.sensitivity = 'is' AND s.project_id IS NOT NULL AND s.project_id <> '' AND length(s.project_id) <= 200
      AND r.started_at IS NOT NULL AND r.ended_at IS NOT NULL AND r.ended_at >= r.started_at
      AND r.ended_at > ? AND r.ended_at <= ?
    GROUP BY s.project_id ORDER BY sureMs DESC, s.project_id ASC LIMIT ?
  `, baslangic, bitis, HAFTALIK_PROJE_AZAMI).map((p) => {
    const kosu = sayi(p.kosu);
    const tokenBilinmeyen = sayi(p.tokenBilinmeyen);
    return {
      projeId: p.projeId, kosu, sureMs: sayi(p.sureMs),
      maliyetUsd: p.maliyet === null || p.maliyet === undefined ? null : Math.max(0, Number(p.maliyet)),
      maliyetiBilinmeyenKosu: sayi(p.bilinmeyen),
      token: tokenBilinmeyen === kosu ? null : { giris: sayi(p.giris), cikis: sayi(p.cikis) },
      tokeniBilinmeyenKosu: tokenBilinmeyen,
    };
  });
}

function rutinSay(db: Db, baslangic: number, bitis: number): HaftalikRutin[] {
  return db.all<HaftalikRutin>(`
    SELECT routine_id AS rutinId,
      SUM(CASE WHEN outcome = 'calisti' THEN 1 ELSE 0 END) AS calisti,
      SUM(CASE WHEN outcome = 'atlandi' THEN 1 ELSE 0 END) AS atlandi,
      SUM(CASE WHEN outcome = 'bekliyor' THEN 1 ELSE 0 END) AS bekliyor
    FROM routine_fire WHERE scheduled_for > ? AND scheduled_for <= ?
    GROUP BY routine_id ORDER BY routine_id LIMIT ?
  `, baslangic, bitis, HAFTALIK_LISTE_AZAMI).map((r) => ({
    rutinId: r.rutinId, calisti: sayi(r.calisti), atlandi: sayi(r.atlandi), bekliyor: sayi(r.bekliyor),
  }));
}

/**
 * Rutinin penceredeki tetikleri sondan geriye art arda `atlandi` ise (>= 2) bayrak. En yeni karar bekleyen
 * telafi (`sor` akışında son tetik hep `bekliyor`, öncekiler `atlandi` olur) sayımı kesmez.
 * Tüm rutinler tek sorguda değerlendirilir; sınır bayraklar bulunduktan sonra rutin kimliği sırasıyla uygulanır.
 */
function bayrakCikar(db: Db, baslangic: number, bitis: number): HaftalikBayrak[] {
  return db.all<{ rutinId: string; adet: number }>(`
    WITH sirali AS (
      SELECT routine_id, outcome,
        ROW_NUMBER() OVER (PARTITION BY routine_id ORDER BY scheduled_for DESC) AS sira
      FROM routine_fire WHERE scheduled_for > ? AND scheduled_for <= ?
    ), ilk AS (
      SELECT routine_id, MIN(sira) AS bas FROM sirali WHERE outcome <> 'bekliyor' GROUP BY routine_id
    ), kesen AS (
      SELECT s.routine_id, MIN(s.sira) AS son FROM sirali s JOIN ilk i ON i.routine_id = s.routine_id
      WHERE s.sira >= i.bas AND s.outcome <> 'atlandi' GROUP BY s.routine_id
    )
    SELECT s.routine_id AS rutinId, COUNT(*) AS adet
    FROM sirali s JOIN ilk i ON i.routine_id = s.routine_id LEFT JOIN kesen k ON k.routine_id = s.routine_id
    WHERE s.sira >= i.bas AND (k.son IS NULL OR s.sira < k.son)
    GROUP BY s.routine_id HAVING COUNT(*) >= 2 ORDER BY s.routine_id LIMIT ?
  `, baslangic, bitis, HAFTALIK_LISTE_AZAMI).map((b) => ({ tur: 'rutin_atlaniyor', rutinId: b.rutinId, adet: sayi(b.adet) }));
}

export function haftalikDerle(db: Db, simdiMs: number): HaftalikOzetSonucu {
  const { baslangic, bitis } = haftalikPencere(simdiMs);
  const rutinler = rutinSay(db, baslangic, bitis);
  const artefakt = db.get<{ adet: number }>(`
    SELECT COUNT(*) AS adet FROM artifact a JOIN run r ON r.id = a.run_id JOIN step s ON s.id = r.step_id
    JOIN task t ON t.id = s.task_id
    WHERE t.sensitivity = 'is' AND a.created_at > ? AND a.created_at <= ?
  `, baslangic, bitis);
  const kosu = db.get<{
    adet: number; maliyet: number | null; bilinmeyen: number; giris: number; cikis: number; tokenBilinmeyen: number;
  }>(`
    SELECT COUNT(*) AS adet, SUM(r.cost_usd) AS maliyet, SUM(CASE WHEN r.cost_usd IS NULL THEN 1 ELSE 0 END) AS bilinmeyen,
      COALESCE(SUM(r.tok_in), 0) AS giris, COALESCE(SUM(r.tok_out), 0) AS cikis,
      SUM(CASE WHEN r.tok_in IS NULL OR r.tok_out IS NULL THEN 1 ELSE 0 END) AS tokenBilinmeyen
    FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id
    WHERE t.sensitivity = 'is' AND r.ended_at > ? AND r.ended_at <= ?
  `, baslangic, bitis);
  return {
    gizli: false, baslangic, bitis,
    gorevler: gorevSay(db, baslangic, bitis),
    rutinler,
    artefakt: sayi(artefakt?.adet),
    // Koşu yoksa maliyet 0; null yalnız "koşu var, hiçbirinin maliyeti bilinmiyor".
    maliyetUsd: sayi(kosu?.adet) === 0 ? 0
      : kosu?.maliyet === null || kosu?.maliyet === undefined ? null : Math.max(0, Number(kosu.maliyet)),
    maliyetiBilinmeyenKosu: sayi(kosu?.bilinmeyen),
    // Ölçülemeyen koşu sıfır sayılmaz: hepsi ölçülemediyse null, kısmen ise ayrı sayı.
    token: sayi(kosu?.adet) > 0 && sayi(kosu?.tokenBilinmeyen) === sayi(kosu?.adet)
      ? null : { giris: sayi(kosu?.giris), cikis: sayi(kosu?.cikis) },
    tokeniBilinmeyenKosu: sayi(kosu?.tokenBilinmeyen),
    bayraklar: bayrakCikar(db, baslangic, bitis),
    projeler: projeSay(db, baslangic, bitis),
  };
}

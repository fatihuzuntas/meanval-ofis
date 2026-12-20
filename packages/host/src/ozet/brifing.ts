// Günlük brifing: dünün İstanbul gün başından beri olanı yalnız SQLite'tan sayar (spawn, model, zamanlayıcı yok).
// Yalnız `is` hassasiyetli görev, koşu ve onay sayılır; ad ya da kimlik dönmez, yalnız sayı.
import type { BrifingSonucu, OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { istanbulGunu } from '../finans/tarih.js';
import { istanbulGunBasi } from '../kisisel/takvim/tipler.js';
import { rutinCalisirMi } from '../rutinler/servis.js';
import { bekleyenOnaySayisi } from '../simdi/depo.js';
import { gunEkle } from '../zamanlayici/gunluk.js';
import { gorevSay } from './haftalik.js';

/** Kayıt modunda dönen boş brifing. */
export const GIZLI_BRIFING: BrifingSonucu = {
  gizli: true, baslangic: 0, bitis: 0, gorevler: { biten: 0, hata: 0 },
  bekleyen: { onay: 0, plan: 0, limit: 0, telafi: 0, ipucu: 0 }, kesilenKosu: 0,
};

/** Pencere: dünün İstanbul gün başı (hariç) → şimdi (dahil). */
export function brifingPencere(simdiMs: number): { baslangic: number; bitis: number } {
  return { baslangic: istanbulGunBasi(gunEkle(istanbulGunu(simdiMs), -1)), bitis: simdiMs };
}

function say(db: Db, sql: string, ...degerler: Array<number | string>): number {
  const adet = db.get<{ adet: number | bigint | null }>(sql, ...degerler)?.adet;
  return adet === null || adet === undefined ? 0 : Number(adet);
}

const IS_KOSUSU = `FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id WHERE t.sensitivity = 'is'`;

/** Kimlik süzgeçli sayım; `kimlikler` undefined ise süzgeçsiz, boşsa 0. */
function kimlikliSay(db: Db, sql: string, sutun: string, kimlikler: readonly string[] | undefined): number {
  if (kimlikler === undefined) return say(db, sql);
  if (kimlikler.length === 0) return 0;
  return say(db, `${sql} AND ${sutun} IN (${kimlikler.map(() => '?').join(', ')})`, ...kimlikler);
}

/**
 * `veri` verilirse telafi ve ipucu arayüzün gösterdiği kümeyle hizalanır:
 * yalnız çalışır rutinlerin ve yapılandırmadaki projelerin satırları sayılır (yetim satır sayılmaz).
 */
export function brifingDerle(db: Db, simdiMs: number, veri?: OfisYaml | null): BrifingSonucu {
  const { baslangic, bitis } = brifingPencere(simdiMs);
  const rutinler = veri === undefined ? undefined : (veri?.rutinler ?? []).filter((r) => rutinCalisirMi(veri, r)).map((r) => r.id);
  const projeler = veri === undefined ? undefined : Object.keys(veri?.projeler ?? {});
  const { biten, hata } = gorevSay(db, baslangic, bitis);
  return {
    gizli: false, baslangic, bitis,
    gorevler: { biten, hata },
    bekleyen: {
      onay: bekleyenOnaySayisi(db, {}),
      plan: say(db, `SELECT COUNT(*) AS adet FROM task WHERE status = 'plan_bekliyor' AND sensitivity = 'is'`),
      limit: say(db, `SELECT COUNT(*) AS adet ${IS_KOSUSU} AND r.status = 'limit_bekliyor'`),
      telafi: kimlikliSay(db, `SELECT COUNT(*) AS adet FROM routine_fire WHERE outcome = 'bekliyor' AND task_id IS NULL`, 'routine_id', rutinler),
      ipucu: kimlikliSay(db, `SELECT COUNT(*) AS adet FROM lifecycle_hint WHERE answer IS NULL`, 'project_id', projeler),
    },
    kesilenKosu: say(db, `SELECT COUNT(*) AS adet ${IS_KOSUSU}
      AND r.status = 'interrupted' AND COALESCE(r.ended_at, r.started_at) > ?`, baslangic),
  };
}

import { IpucuKuraliSemasi, ProjeDurumuSemasi, ProjeGecisKaynagiSemasi, type IpucuKurali, type ProjeDurumu } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';

export interface IpucuSatiri {
  id: number;
  project_id: string;
  rule: IpucuKurali;
  created_at: number;
  answer: 'kabul' | 'ertele' | 'sorma' | null;
  snooze_until: number | null;
}

export function sonGorevBitisi(db: Db, projeId: string): number | null {
  return db.get<{ zaman: number | null }>(
    `SELECT MAX(r.ended_at) AS zaman FROM run r
      JOIN step s ON s.id = r.step_id
      JOIN task t ON t.id = s.task_id
      WHERE r.ended_at IS NOT NULL AND t.status IN ('bitti','hata','iptal')
        AND EXISTS (SELECT 1 FROM step p WHERE p.task_id = t.id AND p.project_id = ?)`, projeId,
  )?.zaman ?? null;
}

/** Bitmemiş görev (planlanıyor, plan bekliyor, sürüyor) varsa taşıma önerisi bekler. */
export function acikGorevVar(db: Db, projeId: string): boolean {
  return db.get(
    `SELECT 1 AS v FROM task t WHERE t.status IN ('planlaniyor','plan_bekliyor','suruyor')
      AND EXISTS (SELECT 1 FROM step s WHERE s.task_id = t.id AND s.project_id = ?) LIMIT 1`, projeId,
  ) !== undefined;
}

/** Ofisin yürüttüğü son push ya da deploy önerisi. */
export function sonYurutulenEylem(db: Db, projeId: string): { zaman: number; tur: 'push' | 'deploy' } | null {
  const s = db.get<{ kind: string; decided_at: number }>(
    `SELECT kind, decided_at FROM proposal WHERE project_id = ? AND status = 'yurutuldu'
      AND kind IN ('git.push', 'deploy') AND decided_at IS NOT NULL ORDER BY decided_at DESC LIMIT 1`, projeId,
  );
  return s ? { zaman: s.decided_at, tur: s.kind === 'deploy' ? 'deploy' : 'push' } : null;
}

export function sonGecisZamani(db: Db, projeId: string): number | null {
  return db.get<{ at: number }>('SELECT at FROM project_transition WHERE project_id = ? ORDER BY id DESC LIMIT 1', projeId)?.at ?? null;
}

/** Proje başına son kayıtlı geçişin hedef durumu (en büyük id). */
export function sonGecisDurumlari(db: Db): Map<string, ProjeDurumu> {
  const satirlar = db.all<{ project_id: string; to_status: string }>(
    'SELECT project_id, to_status FROM project_transition WHERE id IN (SELECT MAX(id) FROM project_transition GROUP BY project_id)',
  );
  const durumlar = new Map<string, ProjeDurumu>();
  for (const s of satirlar) {
    const d = ProjeDurumuSemasi.safeParse(s.to_status);
    if (d.success) durumlar.set(s.project_id, d.data);
  }
  return durumlar;
}

export function oncekiCalismaDurumu(db: Db, projeId: string): ProjeDurumu | null {
  const satir = db.get<{ from_status: string }>(
    "SELECT from_status FROM project_transition WHERE project_id = ? AND from_status IN ('aktif', 'gecici') ORDER BY id DESC LIMIT 1", projeId,
  );
  const s = ProjeDurumuSemasi.safeParse(satir?.from_status);
  return s.success ? s.data : null;
}

export function sonIpucu(db: Db, projeId: string, kural: IpucuKurali): IpucuSatiri | undefined {
  return db.get<IpucuSatiri>(
    'SELECT * FROM lifecycle_hint WHERE project_id = ? AND rule = ? ORDER BY id DESC LIMIT 1', projeId, kural,
  );
}

/** Güncel kurala uymayan yanıtsız ipuçlarını siler; proje başına tek açık kart kalır. */
export function eskiIpuclariniSil(db: Db, projeId: string, gecerli: IpucuKurali | null): void {
  if (gecerli === null) db.run('DELETE FROM lifecycle_hint WHERE project_id = ? AND answer IS NULL', projeId);
  else db.run('DELETE FROM lifecycle_hint WHERE project_id = ? AND answer IS NULL AND rule <> ?', projeId, gecerli);
}

/**
 * Aynı kural yanıt bekliyor, ertelendi ya da "bir daha sorma" dendiyse yeni ipucu açılmaz.
 * Aktif projede salona için verilen ret/erteleme doğrudan arşiv önerisini de kapsar.
 * Simetrik olarak arşiv kartına verilen ret/erteleme aktif projede salona önerisini de kapsar;
 * yalnız kart projenin son durum geçişinden sonra açıldıysa.
 * Arşiv kartında salon seçildiyse arşiv önerisi `arsivMs` boyunca tekrarlanmaz.
 */
export function ipucuEngelli(
  db: Db, projeId: string, kural: IpucuKurali, durum: ProjeDurumu, simdi: number, arsivMs: number,
): boolean {
  const son = sonIpucu(db, projeId, kural);
  if (son && (son.answer === null || son.answer === 'sorma' || (son.snooze_until ?? 0) > simdi || son.created_at >= simdi)) {
    return true;
  }
  if (kural === 'arsive' && durum === 'beklemede' && son?.answer === 'kabul' && simdi - son.created_at < arsivMs) return true;
  if (kural === 'salona' && durum === 'aktif') {
    // Son geçişten önce açılmış arşiv kartı (ör. beklemedeyken verilen ret) salona taşınmaz.
    const arsiv = sonIpucu(db, projeId, 'arsive');
    const gecis = sonGecisZamani(db, projeId);
    if (arsiv === undefined || (gecis !== null && arsiv.created_at < gecis)) return false;
    return arsiv.answer === 'sorma' || (arsiv.snooze_until ?? 0) > simdi;
  }
  if (kural !== 'arsive' || durum !== 'aktif') return false;
  const salon = sonIpucu(db, projeId, 'salona');
  return salon !== undefined && (salon.answer === 'sorma' || (salon.snooze_until ?? 0) > simdi);
}

export function ipucuBul(db: Db, id: number): IpucuSatiri | undefined {
  const s = db.get<IpucuSatiri>('SELECT * FROM lifecycle_hint WHERE id = ?', id);
  return s && IpucuKuraliSemasi.safeParse(s.rule).success ? s : undefined;
}

export function ipucunuYanitla(db: Db, id: number, yanit: NonNullable<IpucuSatiri['answer']>, bitis: number | null): void {
  db.run('UPDATE lifecycle_hint SET answer = ?, snooze_until = ? WHERE id = ? AND answer IS NULL', yanit, bitis, id);
}

// YAML rename ile SQLite kaydı arasındaki kesintiyi açılışta tamamlar.
const GecisSemasi = z.strictObject({
  projeId: z.string().min(1),
  onceki: ProjeDurumuSemasi,
  durum: ProjeDurumuSemasi,
  kaynak: ProjeGecisKaynagiSemasi,
  zaman: z.int().nonnegative(),
  ipucuId: z.int().positive().optional(),
});
export type Gecis = z.infer<typeof GecisSemasi>;

export function bekleyenGecisOku(db: Db): Gecis | null {
  const s = db.get<{ data_json: string }>("SELECT data_json FROM env_snapshot WHERE kind = 'yasam_gecis' AND target = 'ofis'");
  return s ? GecisSemasi.parse(JSON.parse(s.data_json)) : null;
}

export function bekleyenGecisYaz(db: Db, gecis: Gecis): void {
  db.run("INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('yasam_gecis', 'ofis', ?, ?)",
    gecis.zaman, JSON.stringify(gecis));
}

export function bekleyenGecisSil(db: Db): void {
  db.run("DELETE FROM env_snapshot WHERE kind = 'yasam_gecis' AND target = 'ofis'");
}

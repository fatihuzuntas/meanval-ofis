// Defterin elle kilometre taşları (`project_milestone`) ve ilk commit önbelleği (`env_snapshot` 'git-ilk').
import { randomUUID } from 'node:crypto';
import { DefterElleGirdiSemasi, DefterSatiriSemasi, type DefterElleGirdi, type DefterSatiri } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';
import { DefterHatasi } from './hata.js';
import type { DefterImleci } from './otomatik.js';

interface TasSatiri {
  id: string; project_id: string; kind: string; at: number; title: string; data_json: string; revision: number;
}

export interface YeniTas {
  projeId: string;
  zaman: number;
  baslik: string;
  girdi: DefterElleGirdi;
}

function veriJson(girdi: DefterElleGirdi): string {
  const veri: Record<string, unknown> = { ...girdi };
  delete veri['tur'];
  return JSON.stringify(veri);
}

function satira(s: TasSatiri): DefterSatiri | null {
  let veri: unknown;
  try {
    veri = JSON.parse(s.data_json);
  } catch {
    return null;
  }
  // Bozuk ya da eski biçimli kayıt listeyi düşürmez; yalnız o satır atlanır.
  const girdi = DefterElleGirdiSemasi.safeParse({ ...(veri as object), tur: s.kind });
  if (!girdi.success) return null;
  // Satırın tamamı yanıt şemasıyla denetlenir (ör. `revision = 0`): tek bozuk satır sayfayı düşürmez.
  const satir = DefterSatiriSemasi.safeParse({
    id: s.id, kaynak: 'elle', zaman: s.at, baslik: s.title, revizyon: s.revision, icerik: girdi.data,
  });
  return satir.success ? satir.data : null;
}

// İmleç `(at,id)` ve sınır LIMIT'ten önce; yalnız `once` varsa katı `at < once`.
const TAS_SQL = `SELECT * FROM project_milestone
  WHERE project_id = ? AND (at < ? OR (at = ? AND id < ?)) ORDER BY at DESC, id DESC LIMIT ?`;

/**
 * Elle taşlar, defter sırasıyla. `siniri` verilirse en çok o kadar geçerli taş döner; bozuk satır
 * elenirse son okunan satırdan eksik kadar okunur. Sınırsız çağrı tüm adayları döndürür.
 */
export function tasListele(
  db: Db, projeId: string, once: number | undefined, siniri?: number, imlec?: DefterImleci,
): DefterSatiri[] {
  const sonuc: DefterSatiri[] = [];
  let alt = imlec?.once ?? once ?? Number.MAX_SAFE_INTEGER;
  let esit: number | null = imlec?.once ?? null;
  let kimlik: string | null = imlec?.oncekiId ?? null;
  for (;;) {
    const gerek = siniri === undefined ? -1 : siniri - sonuc.length;
    const satirlar = db.all<TasSatiri>(TAS_SQL, projeId, alt, esit, kimlik, gerek);
    for (const s of satirlar) {
      const satir = satira(s);
      if (satir !== null) sonuc.push(satir);
    }
    const son = satirlar.at(-1);
    if (siniri === undefined || son === undefined || satirlar.length < gerek || sonuc.length >= siniri) return sonuc;
    alt = son.at;
    esit = son.at;
    kimlik = son.id;
  }
}

export function tasEkle(db: Db, t: YeniTas, simdi: number): { id: string; revizyon: number } {
  const id = randomUUID();
  db.run(`INSERT INTO project_milestone(id, project_id, kind, at, title, data_json, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`, id, t.projeId, t.girdi.tur, t.zaman, t.baslik, veriJson(t.girdi), simdi, simdi);
  return { id, revizyon: 1 };
}

function varMi(db: Db, id: string): boolean {
  return db.get('SELECT 1 AS v FROM project_milestone WHERE id = ?', id) !== undefined;
}

/** Revizyon denetimli güncelleme: tek yazar kazanır; proje değiştirilemez. */
export function tasGuncelle(db: Db, id: string, revizyon: number, t: YeniTas, simdi: number): number {
  const yeni = revizyon + 1;
  const sonuc = db.run(`UPDATE project_milestone SET kind = ?, at = ?, title = ?, data_json = ?, revision = ?, updated_at = ?
    WHERE id = ? AND project_id = ? AND revision = ?`,
  t.girdi.tur, t.zaman, t.baslik, veriJson(t.girdi), yeni, simdi, id, t.projeId, revizyon);
  if (sonuc.changes !== 1) {
    const sahip = db.get<{ project_id: string }>('SELECT project_id FROM project_milestone WHERE id = ?', id);
    throw new DefterHatasi(sahip === undefined || sahip.project_id !== t.projeId ? 'bulunamadi' : 'revizyon_degisti');
  }
  return yeni;
}

export function tasSil(db: Db, id: string, revizyon: number | undefined): boolean {
  const sonuc = revizyon === undefined
    ? db.run('DELETE FROM project_milestone WHERE id = ?', id)
    : db.run('DELETE FROM project_milestone WHERE id = ? AND revision = ?', id, revizyon);
  if (sonuc.changes === 0 && revizyon !== undefined && varMi(db, id)) throw new DefterHatasi('revizyon_degisti');
  return sonuc.changes > 0;
}

/** Projenin `ust` anına kadarki en son elle kaydı; `haric` türleri (ör. rutin ödeme) sayılmaz. */
export function sonTasZamani(db: Db, projeId: string, ust: number, haric: readonly string[] = []): number | null {
  const yer = haric.map(() => '?').join(', ');
  return db.get<{ zaman: number | null }>(
    `SELECT MAX(at) AS zaman FROM project_milestone WHERE project_id = ? AND at <= ?${yer ? ` AND kind NOT IN (${yer})` : ''}`,
    projeId, ust, ...haric,
  )?.zaman ?? null;
}

const GitIlkSemasi = z.strictObject({ yol: z.string(), zaman: z.int().nonnegative() });
export type GitIlk = z.infer<typeof GitIlkSemasi>;

export function gitIlkOku(db: Db, projeId: string): GitIlk | null {
  const s = db.get<{ data_json: string }>("SELECT data_json FROM env_snapshot WHERE kind = 'git-ilk' AND target = ?", projeId);
  if (s === undefined) return null;
  try {
    const v = GitIlkSemasi.safeParse(JSON.parse(s.data_json));
    return v.success ? v.data : null;
  } catch {
    return null;
  }
}

export function gitIlkYaz(db: Db, projeId: string, kayit: GitIlk, simdi: number): void {
  db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('git-ilk', ?, ?, ?)
    ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
  projeId, simdi, JSON.stringify(kayit));
}

import {
  HesapSagligiSemasi, KrediDurumuSemasi, redact, SaglayiciIdSemasi, type OfisYaml, type SimdiCalisani, type SimdiDurumParams, type SimdiDurumSonucu, type SimdiKotasi,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';

const Durum = z.enum(['kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor']);
const Arac = z.enum(['command', 'file_change', 'read', 'search', 'mcp', 'web_search', 'subagent']);
const KOTA_ESKI_MS = 60 * 60_000;

const KOSULAR_SQL = `FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id
  WHERE r.status IN ('kuyrukta','basliyor','calisiyor','onay_bekliyor','limit_bekliyor') AND t.sensitivity = 'is'`;

interface KosuSatiri {
  id: string; employee_id: string; task_id: string; project_id: string | null; org_id: string | null;
  provider: string; account_id: string; model: string | null; session_id: string | null;
  status: string; son_arac: string | null; baslangic: number; son_olay: number | null; gercek_model: string | null;
}

export interface KosuPidSatiri { id: string; pid: number; pgid: number | null }

export interface ProcSatiri {
  id: string; project_id: string; profile_id: string; pid: number | null; pgid: number | null;
  pid_started_at: number | null; status: string;
}

function semaDegeri<T>(s: z.ZodType<T>, ham: unknown): T | null {
  const r = s.safeParse(ham);
  return r.success ? r.data : null;
}

function model(metin: string | null): string | null {
  return metin !== null && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(metin) && redact(metin) === metin ? metin : null;
}

function etiket(ham: string | undefined): string | null {
  if (!ham || /[@\r\n]/.test(ham)) return null;
  return redact(ham).slice(0, 100);
}

export function calisanlariOku(db: Db, yapilandirma: OfisYaml | null): SimdiCalisani[] {
  const artifactVar = db.get("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'artifact'") !== undefined;
  const gercekModel = artifactVar ? `(SELECT a.effective_model FROM artifact a
      WHERE a.run_id = r.id AND a.provider = r.provider AND a.effective_model IS NOT NULL
      ORDER BY a.created_at DESC LIMIT 1)` : 'NULL';
  const kosular = db.all<KosuSatiri>(`
    SELECT r.id, s.employee_id, s.task_id, s.project_id, r.org_id, r.provider, r.account_id, r.model, r.session_id, r.status,
      COALESCE(r.started_at, t.created_at) AS baslangic, ${gercekModel} AS gercek_model,
      (SELECT ts FROM event WHERE run_id = r.id ORDER BY seq DESC LIMIT 1) AS son_olay,
      (SELECT CASE WHEN json_valid(payload) THEN json_extract(payload, '$.kind') END
        FROM event WHERE run_id = r.id AND type = 'tool_use' ORDER BY id DESC LIMIT 1) AS son_arac
    ${KOSULAR_SQL} ORDER BY baslangic, r.id`);
  const hesaplar = new Map((yapilandirma?.hesaplar ?? []).map(h => [h.id, h]));
  const sonuc: SimdiCalisani[] = [];
  for (const k of kosular) {
    const saglayici = semaDegeri(SaglayiciIdSemasi, k.provider);
    const durum = semaDegeri(Durum, k.status);
    if (!saglayici || !durum) continue;
    const hesap = hesaplar.get(k.account_id);
    sonuc.push({
      source: 'kosu', observedAt: k.son_olay ?? k.baslangic, stale: false, confidence: 'verified',
      calisanId: k.employee_id, gorevId: k.task_id, runId: k.id, projeId: k.project_id,
      kurumId: k.org_id ?? (k.project_id ? yapilandirma?.projeler?.[k.project_id]?.kurum ?? null : null),
      saglayici, hesapId: k.account_id || null, hesapEtiketi: hesap?.saglayici === saglayici ? etiket(hesap.etiket) : null,
      istenenModel: model(k.model), gercekModel: model(k.gercek_model), sessionId: k.session_id,
      durum, sonArac: semaDegeri(Arac, k.son_arac), ustRunId: null,
    });
  }
  return sonuc;
}

export function kosuPidleriniOku(db: Db): KosuPidSatiri[] {
  // Özel koşular kimlik göstermeden sahiplikten düşülmez.
  return db.all<KosuPidSatiri>(`SELECT id, pid, pgid FROM run
    WHERE status IN ('basliyor','calisiyor','onay_bekliyor','limit_bekliyor') AND pid IS NOT NULL`);
}

export function proclariOku(db: Db): ProcSatiri[] {
  return db.all<ProcSatiri>(`SELECT id, project_id, profile_id, pid, pgid, pid_started_at, status FROM proc
    WHERE status NOT IN ('durdu','coktu') ORDER BY started_at, id`);
}

const Zaman = z.int().nonnegative();
const Pencere = z.object({
  kullanim: z.number().nonnegative().nullable(),
  sifirlanma: Zaman.nullable(), durum: z.enum(['allowed', 'allowed_warning', 'rejected']).nullable(),
  ts: Zaman.optional(),
  grup: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_. -]{0,63}$/).optional(),
});
/** orkestrasyon/kota.ts KREDI_ANAHTARI ile aynı; pencere adı süzgecinden geçmez. */
const KREDI_ANAHTARI = '$kredi';

interface KotaSatiri {
  account_id: string; health: string; source: string | null; observed_at: number;
  limited_until: number | null; windows_json: string | null;
}

function hamPencereler(s: KotaSatiri | undefined): Record<string, unknown> {
  if (!s?.windows_json) return {};
  try {
    const ham = JSON.parse(s.windows_json) as unknown;
    return typeof ham === 'object' && ham !== null && !Array.isArray(ham) ? (ham as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function kotayiAyristir(s: KotaSatiri | undefined, simdi: number): SimdiKotasi['pencereler'] {
  const ham = hamPencereler(s);
  if (s === undefined) return [];
  const pencereler: SimdiKotasi['pencereler'] = [];
  for (const [ad, girdi] of Object.entries(ham)) {
    const p = semaDegeri(Pencere, girdi);
    // ':' model bazlı pencere içindir (seven_day_model:<ad>).
    if (!p || !/^[A-Za-z0-9][A-Za-z0-9_.: -]{0,63}$/.test(ad) || redact(ad) !== ad) continue;
    const observedAt = p.ts ?? s.observed_at;
    const grup = p.grup !== undefined && redact(p.grup) === p.grup ? p.grup : undefined;
    pencereler.push({
      ad, kullanim: p.kullanim, sifirlanma: p.sifirlanma, durum: p.durum,
      observedAt, stale: simdi - observedAt >= KOTA_ESKI_MS || (p.sifirlanma !== null && simdi >= p.sifirlanma),
      confidence: 'verified', ...(grup === undefined ? {} : { grup }),
    });
  }
  return pencereler;
}

export function kotalariOku(db: Db, veri: OfisYaml | null, simdi: number, aranan: ReadonlySet<string> | null): SimdiKotasi[] {
  const durumlar = new Map(db.all<KotaSatiri>(`SELECT account_id, health, source, observed_at, limited_until, windows_json
    FROM account_state`).map(k => [k.account_id, k]));
  const sonuc: SimdiKotasi[] = [];
  for (const h of veri?.hesaplar ?? []) {
    if (aranan !== null && !aranan.has(h.id)) continue;
    const s = durumlar.get(h.id);
    const kaynak = s?.source === 'kosu' || s?.source === 'yokla' ? s.source : 'yok';
    const bitis = s?.limited_until ?? null;
    const saglik = kaynak === 'yok' || (s?.health === 'limitli' && bitis !== null && bitis <= simdi)
      ? 'bilinmiyor' : semaDegeri(HesapSagligiSemasi, s?.health) ?? 'bilinmiyor';
    const observedAt = s?.observed_at ?? null;
    const pencereler = kaynak === 'yok' ? [] : kotayiAyristir(s, simdi);
    const kredi = kaynak === 'yok' ? null : semaDegeri(KrediDurumuSemasi, hamPencereler(s)[KREDI_ANAHTARI]);
    sonuc.push({
      hesapId: h.id, saglayici: h.saglayici, hesapEtiketi: etiket(h.etiket), saglik,
      source: kaynak, confidence: kaynak === 'yok' ? 'unknown' : 'verified',
      stale: observedAt !== null && (simdi - observedAt >= KOTA_ESKI_MS || (pencereler.length > 0 && pencereler.every(p => p.stale))),
      observedAt, limitBitis: saglik === 'limitli' ? bitis : null, pencereler, kredi,
    });
  }
  return sonuc;
}

export function kurumKullanimiOku(db: Db, kurumId?: string): SimdiDurumSonucu['kurumKullanimi'] {
  return db.all<SimdiDurumSonucu['kurumKullanimi'][number]>(`
    SELECT r.org_id AS kurumId, SUM(r.tok_in) AS tokenGirdi, SUM(r.tok_out) AS tokenCikti, SUM(r.cost_usd) AS maliyetUsd
    FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id
    WHERE r.org_id IS NOT NULL AND t.sensitivity = 'is' AND (? IS NULL OR r.org_id = ?) GROUP BY r.org_id
    ORDER BY r.org_id`, kurumId ?? null, kurumId ?? null);
}

export function bekleyenOnaySayisi(db: Db, filtre: SimdiDurumParams): number {
  return db.get<{ sayi: number }>(`
    SELECT COUNT(*) AS sayi FROM approval a JOIN task t ON t.id = a.task_id
    LEFT JOIN run r ON r.id = a.run_id LEFT JOIN step s ON s.id = r.step_id
    WHERE a.status = 'bekliyor' AND t.sensitivity = 'is'
      AND (? IS NULL OR r.org_id = ?) AND (? IS NULL OR s.project_id = ?) AND (? IS NULL OR s.employee_id = ?)`,
  filtre.kurumId ?? null, filtre.kurumId ?? null, filtre.projeId ?? null, filtre.projeId ?? null,
  filtre.calisanId ?? null, filtre.calisanId ?? null)?.sayi ?? 0;
}

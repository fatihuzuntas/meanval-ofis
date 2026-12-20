import { z } from 'zod';
import type { Db } from '../db.js';
import type { M5BildirimBaglami } from '../ortamlar/coolify/saglik.js';

const TEKRAR_MS = 60 * 60_000;
const Konu = z.enum(['gorev.bitti', 'onay.bekliyor']);
const Kayit = z.object({ gorevId: z.string().min(1), onayId: z.string().min(1).optional() });
const OpakKimlik = z.uuid();
const OnayTuru = z.enum(['git.push', 'deploy', 'yayin', 'mesaj', 'odeme', 'db.canli', 'silme.kalici', 'uzak.kabuk', 'mcp.dis']);

interface OlaySatiri { id: number; ts: number; type: string; payload: string }
interface OnaySatiri { id: string; kind: string; action_type: string | null; org_id: string | null; project_id: string | null }

export class SimdiIsBildirimleri {
  constructor(private readonly db: Db, private readonly b: M5BildirimBaglami) {}

  tik(simdi: number): void {
    const imlec = this.db.get<{ observed_at: number }>(`SELECT observed_at FROM env_snapshot
      WHERE kind = 'm5_bildirim' AND target = 'is_imleci'`)?.observed_at ?? 0;
    const olaylar = this.db.all<OlaySatiri>(`SELECT id, ts, type, payload FROM event
      WHERE id > ? AND type IN ('gorev.bitti', 'onay.bekliyor') ORDER BY id LIMIT 200`, imlec);
    for (const olay of olaylar) this.#olay(olay, simdi);
    const son = olaylar.at(-1)?.id;
    if (son !== undefined) {
      this.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('m5_bildirim', 'is_imleci', ?, '{}')
        ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at`, son);
    }
    this.#hatirlat(simdi);
  }

  #olay(olay: OlaySatiri, simdi: number): void {
    const tur = Konu.safeParse(olay.type);
    let ham: unknown;
    try { ham = JSON.parse(olay.payload) as unknown; } catch { return; }
    const r = Kayit.safeParse(ham);
    if (!r.success || !tur.success) return;
    const { gorevId, onayId } = r.data;
    if (tur.data === 'onay.bekliyor') {
      const onay = onayId ? this.#bekleyen(onayId) : undefined;
      if (onay) this.#onayEkle(onay, false, olay, simdi);
      return;
    }
    const izin = this.b.politika.izin('telegram', 'task_done');
    if (!izin || olay.ts < izin.kabulAni) return;
    const gorev = this.db.get<{ org_id: string | null; employee_id: string; project_id: string | null; sensitivity: string }>(`
      SELECT r.org_id, s.employee_id, s.project_id, t.sensitivity FROM task t JOIN step s ON s.task_id = t.id JOIN run r ON r.step_id = s.id
      WHERE t.id = ? AND t.status = 'bitti' AND r.status = 'bitti'
      ORDER BY s.idx DESC, r.attempt DESC LIMIT 1`, gorevId);
    // v4 §27.5: `finans` görevi hiç bildirilmez; `ozel` görev başlıksız "Kişisel görev bitti" (yük yalnız opak kimlik).
    if (!gorev || gorev.sensitivity === 'finans') return;
    if (gorev.sensitivity === 'ozel') {
      if (!OpakKimlik.safeParse(gorevId).success) return;
      this.b.depo.olaylaEkle(this.b.yazici, {
        topic: 'task_done', channel: 'telegram', sensitivity: 'ozel', policyRevision: izin.revizyon,
        dedupeKey: `task_done:${gorevId}`, refId: gorevId, sourceEventId: olay.id,
      }, simdi);
      return;
    }
    if (gorev.sensitivity !== 'is') return;
    const artifactVar = this.db.get("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'artifact'") !== undefined;
    const ciktiSayisi = artifactVar ? this.db.get<{ sayi: number }>(`
      SELECT COUNT(*) AS sayi FROM artifact a JOIN run r ON r.id = a.run_id JOIN step s ON s.id = r.step_id
      WHERE s.task_id = ?`, gorevId)?.sayi ?? 0 : 0;
    this.b.depo.olaylaEkle(this.b.yazici, {
      topic: 'task_done', channel: 'telegram', sensitivity: 'is', policyRevision: izin.revizyon,
      dedupeKey: `task_done:${gorevId}`, refId: gorevId, sourceEventId: olay.id,
      ...(gorev.org_id ? { orgId: gorev.org_id } : {}),
      payload: { durum: 'bitti', ciktiSayisi, gorevId, calisanId: gorev.employee_id,
        ...(gorev.project_id ? { projeId: gorev.project_id } : {}) },
    }, simdi);
  }

  // Bilerek görev bağlı (`JOIN task`): İş Kabul kartının görevsiz `db.canli` onayı yalnız masaüstündeki
  // kartta onaylanabilir, Telegram'a gitmez ve sayılmaz; Şu An sayacı (simdi/depo.ts) da aynı kuralı izler.
  #bekleyen(id: string): OnaySatiri | undefined {
    return this.db.get<OnaySatiri>(`SELECT a.id, a.kind, a.action_type, r.org_id, s.project_id FROM approval a JOIN task t ON t.id = a.task_id
      LEFT JOIN run r ON r.id = a.run_id LEFT JOIN step s ON s.id = r.step_id WHERE a.id = ? AND a.status = 'bekliyor' AND t.sensitivity = 'is'`, id);
  }

  #onayEkle(onay: OnaySatiri, hatirlatma: boolean, olay: OlaySatiri | undefined, simdi: number): void {
    const izin = this.b.politika.izin('telegram', 'approval_pending');
    if (!izin || (olay && olay.ts < izin.kabulAni)) return;
    const eylem = OnayTuru.safeParse(onay.action_type);
    const bekleyen = this.db.get<{ sayi: number }>(`
      SELECT COUNT(*) AS sayi FROM approval a JOIN task t ON t.id = a.task_id
      WHERE a.status = 'bekliyor' AND t.sensitivity = 'is'`)?.sayi ?? 0;
    this.b.depo.olaylaEkle(this.b.yazici, {
      topic: 'approval_pending', channel: 'telegram', sensitivity: 'is', policyRevision: izin.revizyon,
      dedupeKey: `approval_pending:${onay.id}${hatirlatma ? ':hatirlatma' : ''}`, refId: onay.id,
      ...(olay ? { sourceEventId: olay.id } : {}), ...(onay.org_id ? { orgId: onay.org_id } : {}),
      payload: { tur: onay.kind === 'plan' ? 'plan' : eylem.success ? eylem.data : 'dis_eylem', bekleyen, hatirlatma,
        ...(onay.project_id ? { projeId: onay.project_id } : {}) },
    }, simdi);
  }

  #hatirlat(simdi: number): void {
    const satirlar = this.db.all<{ ref_id: string; dedupe_key: string; sent_at: number | null; status: string }>(`
      SELECT n.ref_id, n.dedupe_key, n.sent_at, COALESCE(a.status, 'expired') AS status
      FROM notification_outbox n LEFT JOIN approval a ON a.id = n.ref_id WHERE n.topic = 'approval_pending'
      AND n.channel = 'telegram' AND n.ref_id IS NOT NULL
      AND (n.status = 'bekliyor' AND COALESCE(a.status, '') <> 'bekliyor'
        OR n.status = 'gonderildi' AND n.sent_at <= ? AND a.status = 'bekliyor'
        AND n.dedupe_key NOT LIKE '%:hatirlatma'
        AND NOT EXISTS (SELECT 1 FROM notification_outbox x WHERE x.channel = n.channel
          AND x.dedupe_key = n.dedupe_key || ':hatirlatma'))`, simdi - TEKRAR_MS);
    for (const s of satirlar) {
      if (s.status !== 'bekliyor') {
        this.b.depo.anahtarlaIptal('telegram', s.dedupe_key);
      } else {
        const onay = this.#bekleyen(s.ref_id);
        if (onay) this.#onayEkle(onay, true, undefined, simdi);
      }
    }
  }
}

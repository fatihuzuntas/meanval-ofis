import { randomUUID } from 'node:crypto';
import { redactDerin, type GizlilikSinifi, type TelegramOlayTuru } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import { vadeGrubununBekleyenleri } from '../vade/teslimGrubu.js';

export type OutboxKanali = 'telegram' | 'mac';
export type OutboxDurumu = 'bekliyor' | 'gonderildi' | 'teslim_edilemedi' | 'iptal';
export type OutboxHatasi = 'zaman_asimi' | 'ag_hatasi' | 'telegram_429' | 'telegram_api' | 'kanal_hatasi';

export interface OutboxGirdisi {
  dedupeKey: string;
  topic: TelegramOlayTuru;
  channel: OutboxKanali;
  sensitivity: GizlilikSinifi;
  policyRevision: string;
  refId?: string;
  orgId?: string;
  sourceEventId?: number;
  payload?: unknown;
}

export interface OutboxKaydi {
  id: string;
  dedupe_key: string;
  topic: TelegramOlayTuru;
  channel: OutboxKanali;
  sensitivity: GizlilikSinifi;
  policy_revision: string;
  ref_id: string | null;
  org_id: string | null;
  source_event_id: number | null;
  payload_json: string;
  status: OutboxDurumu;
  attempts: number;
  next_attempt_at: number | null;
  lease_until: number | null;
  sent_at: number | null;
  channel_ref: string | null;
  last_error: OutboxHatasi | null;
  parca_imleci: string | null;
}

export type OutboxLease = OutboxKaydi & { lease_until: number };
export const OUTBOX_LEASE_MS = 45_000;
export const EN_COK_DENEME = 5;

const OpakKimlik = z.uuid();
const IPTALDEN_CANLANAN: ReadonlySet<TelegramOlayTuru> = new Set(['gunluk_ozet']);

export class OutboxDeposu {
  constructor(private readonly db: Db) {}

  /** Kaynak olayla aynı transaction içinde de çağrılabilir. */
  ekle(girdi: OutboxGirdisi, simdi: number, id = randomUUID()): string | null {
    if (girdi.sensitivity !== 'is' && !OpakKimlik.safeParse(girdi.refId).success) {
      throw new Error('Kişisel outbox kaydı opak kimlik gerektirir');
    }
    const yuk = girdi.sensitivity === 'is' ? redactDerin(girdi.payload ?? {}) : { kimlik: girdi.refId };
    const sonuc = this.db.run(`
      INSERT INTO notification_outbox
        (id, dedupe_key, source_event_id, topic, ref_id, payload_json, policy_revision,
         org_id, channel, sensitivity, status, next_attempt_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'bekliyor', ?)
      ON CONFLICT(channel, dedupe_key) DO NOTHING
    `, id, girdi.dedupeKey, girdi.sourceEventId ?? null, girdi.topic, girdi.refId ?? null,
    JSON.stringify(yuk), girdi.policyRevision, girdi.orgId ?? null, girdi.channel, girdi.sensitivity, simdi);
    return sonuc.changes === 1 ? id : null;
  }

  /** Üretilen bildirim ile kuyruk olayı aynı commit'te görünür. */
  olaylaEkle(yazici: OlayYazici, girdi: OutboxGirdisi, simdi: number): string | null {
    const mevcut = this.db.get<Pick<OutboxKaydi, 'id' | 'status' | 'policy_revision' | 'sent_at' | 'channel_ref'>>(`
      SELECT id, status, policy_revision, sent_at, channel_ref FROM notification_outbox WHERE channel = ? AND dedupe_key = ?
    `, girdi.channel, girdi.dedupeKey);
    if (mevcut !== undefined) return this.#iptaliCanlandir(yazici, mevcut, girdi, simdi);
    const id = randomUUID();
    try {
      yazici.onayYaz({ type: 'notification.queued', ts: simdi, outboxId: id }, (db) => {
        if (db !== this.db) throw new Error('Olay yazıcısı ve outbox aynı veritabanını kullanmalı');
        if (this.ekle(girdi, simdi, id) === null) throw new TekrarKayit();
      });
    } catch (hata) {
      if (hata instanceof TekrarKayit) return null;
      throw hata;
    }
    return id;
  }

  /**
   * Eski politika revizyonuyla iptal olmuş, hiç gönderilmemiş günlük özet yeni kabulle bir kez canlanır
   * (SIR-07: yeniden kabulden sonra o günün özeti kaybolmaz). Aynı revizyonda canlanmaz (döngü yok).
   */
  #iptaliCanlandir(
    yazici: OlayYazici, m: Pick<OutboxKaydi, 'id' | 'status' | 'policy_revision' | 'sent_at' | 'channel_ref'>,
    girdi: OutboxGirdisi, simdi: number,
  ): string | null {
    if (!IPTALDEN_CANLANAN.has(girdi.topic) || m.status !== 'iptal' || m.sent_at !== null || m.channel_ref !== null ||
        m.policy_revision === girdi.policyRevision || girdi.sensitivity !== 'is') return null;
    try {
      yazici.onayYaz({ type: 'notification.queued', ts: simdi, outboxId: m.id }, (db) => {
        if (db !== this.db) throw new Error('Olay yazıcısı ve outbox aynı veritabanını kullanmalı');
        const degisen = db.run(`UPDATE notification_outbox SET status = 'bekliyor', next_attempt_at = ?, attempts = 0,
          last_error = NULL, lease_until = NULL, parca_imleci = NULL, policy_revision = ?, payload_json = ?, ref_id = ?
          WHERE id = ? AND status = 'iptal' AND sent_at IS NULL AND channel_ref IS NULL`,
        simdi, girdi.policyRevision, JSON.stringify(redactDerin(girdi.payload ?? {})), girdi.refId ?? null, m.id).changes;
        if (degisen !== 1) throw new TekrarKayit();
      });
    } catch (hata) {
      if (hata instanceof TekrarKayit) return null;
      throw hata;
    }
    return m.id;
  }

  al(id: string): OutboxKaydi | undefined {
    return this.db.get<OutboxKaydi>('SELECT * FROM notification_outbox WHERE id = ?', id);
  }

  /** İptal satırı sayılmaz: politika yeniden kabul edilince o günün özeti kaybolmasın (SIR-07). */
  sonRef(channel: OutboxKanali, topic: TelegramOlayTuru): string | null {
    return this.db.get<{ ref_id: string | null }>(`
      SELECT ref_id FROM notification_outbox WHERE channel = ? AND topic = ? AND ref_id IS NOT NULL
        AND status <> 'iptal'
      ORDER BY ref_id DESC LIMIT 1
    `, channel, topic)?.ref_id ?? null;
  }

  kirala(simdi: number): OutboxLease | undefined {
    return this.db.get<OutboxLease>(`
      UPDATE notification_outbox SET lease_until = ? WHERE id = (
        SELECT id FROM notification_outbox
        WHERE status = 'bekliyor' AND next_attempt_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
        ORDER BY next_attempt_at, rowid LIMIT 1
      ) RETURNING *
    `, simdi + OUTBOX_LEASE_MS, simdi, simdi);
  }

  teslimGrubuKirala(simdi: number, sinir: number): OutboxLease[] {
    return this.db.tx(() => {
      const ilk = this.kirala(simdi);
      if (ilk === undefined) return [];
      if (ilk.channel !== 'telegram' || !ilk.dedupe_key.startsWith('vade:')) return [ilk];
      const digerleri = vadeGrubununBekleyenleri(this.db, ilk, simdi).slice(0, sinir - 1);
      return [ilk, ...digerleri.map(kayit => {
        this.db.run('UPDATE notification_outbox SET lease_until = ? WHERE id = ?', ilk.lease_until, kayit.id);
        return { ...kayit, lease_until: ilk.lease_until };
      })];
    });
  }

  teslimeHazir(kayit: OutboxLease, simdi: number): boolean {
    return kayit.lease_until > simdi && this.al(kayit.id)?.lease_until === kayit.lease_until;
  }

  teslim(kayit: OutboxLease, simdi: number, kanalRef: string, sonrakiImlec: string | null): boolean {
    return this.db.run(`
      UPDATE notification_outbox SET status = ?, sent_at = ?, next_attempt_at = ?, channel_ref = ?,
        parca_imleci = ?, lease_until = NULL, last_error = NULL
      WHERE id = ? AND status = 'bekliyor' AND lease_until = ?
    `, sonrakiImlec === null ? 'gonderildi' : 'bekliyor', sonrakiImlec === null ? simdi : null,
    sonrakiImlec === null ? null : simdi, kanalRef, sonrakiImlec, kayit.id, kayit.lease_until).changes === 1;
  }

  /** Teslim edilen her satırın kimliği (her biri kendi `notification.sent` olayını alır, kusur 8). */
  grubuTeslimEt(kayitlar: readonly OutboxLease[], simdi: number, kanalRef: string): string[] {
    return this.db.tx(() => kayitlar.filter(kayit => this.teslim(kayit, simdi, kanalRef, null)).map(kayit => kayit.id));
  }

  hata(kayit: OutboxLease, hata: OutboxHatasi, sonraki: number): OutboxDurumu | null {
    const durum = kayit.attempts + 1 >= EN_COK_DENEME ? 'teslim_edilemedi' : 'bekliyor';
    const sonuc = this.db.run(`
      UPDATE notification_outbox SET status = ?, attempts = attempts + 1, next_attempt_at = ?,
        lease_until = NULL, last_error = ? WHERE id = ? AND status = 'bekliyor' AND lease_until = ?
    `, durum, durum === 'bekliyor' ? sonraki : null, hata, kayit.id, kayit.lease_until);
    return sonuc.changes === 1 ? durum : null;
  }

  ertele(kayit: OutboxLease, sonraki: number): void {
    this.db.run(`
      UPDATE notification_outbox SET next_attempt_at = ?, lease_until = NULL
      WHERE id = ? AND status = 'bekliyor' AND lease_until = ?
    `, sonraki, kayit.id, kayit.lease_until);
  }

  iptal(kayit: OutboxLease): boolean {
    return this.db.run(`
      UPDATE notification_outbox SET status = 'iptal', next_attempt_at = NULL, lease_until = NULL
      WHERE id = ? AND status = 'bekliyor' AND lease_until = ?
    `, kayit.id, kayit.lease_until).changes === 1;
  }

  vadeSatirlari(): Pick<OutboxKaydi, 'dedupe_key' | 'status'>[] {
    return this.db.all("SELECT dedupe_key, status FROM notification_outbox WHERE dedupe_key LIKE 'vade:%'");
  }

  /** Kaynakta vadesi değişen veya çözülen bekleyen bildirimi geçersiz kılar. */
  anahtarlaIptal(channel: OutboxKanali, dedupeKey: string): boolean {
    return this.db.run(`
      UPDATE notification_outbox SET status = 'iptal', next_attempt_at = NULL, lease_until = NULL
      WHERE channel = ? AND dedupe_key = ? AND status = 'bekliyor'
    `, channel, dedupeKey).changes === 1;
  }

  vadeYenidenEtkinlestir(girdi: OutboxGirdisi, simdi: number): boolean {
    const yuk = girdi.sensitivity === 'is' ? redactDerin(girdi.payload ?? {}) : { kimlik: girdi.refId };
    return this.db.run(`UPDATE notification_outbox SET status = 'bekliyor', next_attempt_at = ?,
      attempts = 0, last_error = NULL, policy_revision = ?, payload_json = ?, lease_until = NULL,
      topic = ?, ref_id = ?, org_id = ?, sensitivity = ?
      WHERE channel = ? AND dedupe_key = ? AND status = 'iptal' AND sent_at IS NULL AND channel_ref IS NULL`,
    simdi, girdi.policyRevision, JSON.stringify(yuk), girdi.topic, girdi.refId ?? null, girdi.orgId ?? null,
    girdi.sensitivity, girdi.channel, girdi.dedupeKey).changes === 1;
  }

  hizSiniriAl(hedef: string, simdi: number): number | null {
    return this.db.get<{ observed_at: number }>(`
      SELECT observed_at FROM env_snapshot WHERE kind = 'telegram_retry_after' AND target = ? AND observed_at > ?
    `, hedef, simdi)?.observed_at ?? null;
  }

  hizSiniriKaydet(hedef: string, bitis: number, simdi: number): void {
    this.db.tx(() => {
      this.db.run("DELETE FROM env_snapshot WHERE kind = 'telegram_retry_after' AND observed_at <= ?", simdi);
      this.db.run(`
        INSERT INTO env_snapshot(kind, target, observed_at, data_json)
        VALUES ('telegram_retry_after', ?, ?, '{}')
        ON CONFLICT(kind, target) DO UPDATE SET observed_at = MAX(observed_at, excluded.observed_at)
      `, hedef, bitis);
    });
  }

  yenidenDene(id: string, simdi: number): boolean {
    return this.db.run(`
      UPDATE notification_outbox SET status = 'bekliyor', attempts = 0, next_attempt_at = ?, last_error = NULL
      WHERE id = ? AND status = 'teslim_edilemedi'
    `, simdi, id).changes === 1;
  }

  hatalar(): Pick<OutboxKaydi, 'id' | 'channel' | 'status' | 'attempts' | 'last_error' | 'next_attempt_at'>[] {
    return this.db.all(`
      SELECT id, channel, status, attempts, last_error, next_attempt_at FROM notification_outbox
      WHERE last_error IS NOT NULL AND status IN ('bekliyor','teslim_edilemedi') ORDER BY rowid DESC
    `);
  }
}

class TekrarKayit extends Error {}

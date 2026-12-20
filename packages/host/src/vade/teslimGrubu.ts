import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OutboxDeposu, OutboxGirdisi, OutboxKaydi } from '../outbox/depo.js';

class TekrarVadeKaydi extends Error {}

function grupSutunuVarMi(db: Db): boolean {
  return db.get("SELECT 1 FROM pragma_table_info('notification_outbox') WHERE name = 'vade_teslim_grubu'") !== undefined;
}

export function vadeTeslimGrubu(aday: { grup?: string; channel: OutboxGirdisi['channel'] }, gun: string, alici: string): string | null {
  if (aday.channel !== 'telegram' || aday.grup === undefined) return null;
  return createHash('sha256').update(JSON.stringify([aday.channel, alici, gun, aday.grup])).digest('base64url');
}

export function grupluVadeyiKuyrugaAl(
  depo: OutboxDeposu, yazici: OlayYazici, girdi: OutboxGirdisi, grup: string, simdi: number,
): void {
  try {
    const id = randomUUID();
    // Grup üyeliği ve tekil teslim anahtarı birlikte yazılır.
    yazici.onayYaz({ type: 'notification.queued', ts: simdi, outboxId: id }, db => {
      if (!grupSutunuVarMi(db)) {
        db.exec(`ALTER TABLE notification_outbox ADD COLUMN vade_teslim_grubu TEXT;
          CREATE INDEX vade_teslim_grup_idx ON notification_outbox(vade_teslim_grubu) WHERE vade_teslim_grubu IS NOT NULL`);
      }
      if (depo.ekle(girdi, simdi, id) === null) throw new TekrarVadeKaydi();
      db.run('UPDATE notification_outbox SET vade_teslim_grubu = ? WHERE id = ?', grup, id);
    });
  } catch (hata) {
    if (!(hata instanceof TekrarVadeKaydi)) throw hata;
  }
}

/** Teslim sırasında güncel politika ve uygunluk her satır için ayrı denetlenir. */
export function vadeGrubununBekleyenleri(db: Db, kayit: OutboxKaydi, simdi: number): OutboxKaydi[] {
  if (!grupSutunuVarMi(db)) return [];
  return db.all(`SELECT * FROM notification_outbox
    WHERE vade_teslim_grubu = (SELECT vade_teslim_grubu FROM notification_outbox WHERE id = ?) AND id <> ?
      AND status = 'bekliyor' AND next_attempt_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
      AND policy_revision = ? AND channel = ? ORDER BY rowid`, kayit.id, kayit.id, simdi, simdi,
  kayit.policy_revision, kayit.channel);
}

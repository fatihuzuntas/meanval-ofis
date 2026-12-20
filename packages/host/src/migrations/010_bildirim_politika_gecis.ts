import type { Migration } from './index.js';

/**
 * Bulgu 14: eski biçimli bildirim kabulünün ilk doğrulamada bağlandığı daraltılmış özet.
 * Eski host tabloyu `OutboxPolitikasi` kurulurken açıyordu; IF NOT EXISTS o DB'lerde satırları korur.
 */
export const bildirimPolitikaGecis010: Migration = {
  surum: 10,
  ad: '010_bildirim_politika_gecis',
  uygula(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS notification_policy_gecis(channel TEXT NOT NULL,
      policy_revision TEXT NOT NULL, config_hash TEXT NOT NULL, PRIMARY KEY(channel, policy_revision))`);
    return undefined;
  },
};

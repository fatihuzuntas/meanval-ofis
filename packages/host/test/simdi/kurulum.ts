import { OfisYamlSemasi } from '@ofis/contracts';
import { dbAc } from '../../src/db.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { m1aOutbox004 } from '../../src/migrations/004_m1a_outbox.js';
import { bildirimPolitikaGecis010 } from '../../src/migrations/010_bildirim_politika_gecis.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';

export const AN = Date.parse('2026-11-22T06:00:00Z');
export const KONULAR = ['coolify_unhealthy', 'task_done', 'approval_pending'] as const;

export function m5Ayar(ek: Record<string, unknown> = {}) {
  return OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' },
    kurumlar: { meanval: { ad: 'Meanval' }, ikincil: { ad: 'İkincil' }, kisisel: { ad: 'Kişisel' } },
    ...ek,
  });
}

export function m5Db() {
  const db = dbAc(':memory:');
  cekirdek001.uygula(db);
  m1aOutbox004.uygula(db);
  bildirimPolitikaGecis010.uygula(db);
  return db;
}

export function m5Outbox(db = m5Db()) {
  const yazici = new OlayYazici(db);
  const depo = new OutboxDeposu(db);
  const configHash = 'a'.repeat(64);
  const aliciHash = aliciOzeti('telegram', '123456');
  const politika = new OutboxPolitikasi(db, k => k === 'telegram' ? { configHash, olaylar: KONULAR } : null);
  politika.kabulEt(yazici, { channel: 'telegram', configHash, aliciHash, olaylar: KONULAR, simdi: AN });
  return { db, yazici, depo, politika, kapat: () => { yazici.kapat(); db.kapat(); } };
}

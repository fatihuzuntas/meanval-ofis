import { createHash, randomUUID } from 'node:crypto';
import { TelegramOlayTuruSemasi, type OfisYaml, type TelegramOlayTuru } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OutboxKanali } from './depo.js';

const Hash = z.string().regex(/^[0-9a-f]{64}$/);
const OlayHash = z.string().regex(/^[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/);
const Kabul = z.object({
  type: z.literal('notification.policy_accepted'),
  source: z.literal('kullanici'),
  ts: z.int().nonnegative(),
  channel: z.enum(['telegram', 'mac']),
  policy_revision: z.uuid(),
  config_hash: OlayHash,
  alici_hash: OlayHash,
  olaylar: z.array(TelegramOlayTuruSemasi).min(1),
});

export interface EtkinKanalPolitikasi {
  configHash: string;
  olaylar: readonly TelegramOlayTuru[];
  /** Eski özet biçimiyle yazılmış kabuller (geçiş): blok aynı kaldıkça geçerli. Yeni kabul `configHash` yazar. */
  uyumluHashler?: readonly string[];
  /** Eski özetin kapsadığı konular; yeni eklenenler ayrı kabul ister. */
  uyumluOlaylar?: readonly TelegramOlayTuru[];
}

export type PolitikaKaynagi = (kanal: OutboxKanali) => EtkinKanalPolitikasi | null;

export function telegramPolitikaKaynagi(
  etkin: () => OfisYaml | null,
  configHash: () => string | null,
): PolitikaKaynagi {
  return (kanal) => {
    if (kanal !== 'telegram') return null;
    const ayar = etkin()?.telegram;
    const hash = configHash();
    if (ayar?.etkin !== true || !ayar.sir || !ayar.sohbetSir || hash === null) return null;
    return { configHash: hash, olaylar: ayar.olaylar ?? [] };
  };
}

export function aliciOzeti(kanal: OutboxKanali, alici: string): string {
  return createHash('sha256').update(JSON.stringify([kanal, alici])).digest('hex');
}

// Ayraçlar olay günlüğündeki özeti düz 64 haneli bir sırdan ayırır.
function olayHashi(hash: string): string {
  return Hash.parse(hash).replace(/(.{16})(?=.)/g, '$1-');
}

/** `notification_policy_gecis` tablosu göç 010'la kurulur (eski biçimli kabulün daraltılmış özeti, bulgu 14). */
export class OutboxPolitikasi {
  constructor(private readonly db: Db, private readonly etkin: PolitikaKaynagi) {}

  /** Host, kullanıcının somut alıcı ve olay kartını kabul etmesinden sonra çağırır. */
  kabulEt(yazici: OlayYazici, girdi: {
    channel: OutboxKanali;
    configHash: string;
    aliciHash: string;
    olaylar: readonly TelegramOlayTuru[];
    simdi: number;
  }): string {
    const etkin = this.etkin(girdi.channel);
    if (etkin?.configHash !== girdi.configHash || !girdi.olaylar.every((konu) => etkin.olaylar.includes(konu))) {
      throw new Error('Bildirim onayı etkin yapılandırmayla eşleşmiyor');
    }
    const olay = Kabul.parse({
      type: 'notification.policy_accepted', source: 'kullanici', ts: girdi.simdi, channel: girdi.channel,
      policy_revision: randomUUID(), config_hash: olayHashi(girdi.configHash), alici_hash: olayHashi(girdi.aliciHash),
      olaylar: girdi.olaylar,
    });
    yazici.onayYaz(olay);
    return olay.policy_revision;
  }

  izin(kanal: OutboxKanali, konu: TelegramOlayTuru): { revizyon: string; aliciHash: string; kabulAni: number } | null {
    const etkin = this.etkin(kanal);
    if (!etkin?.olaylar.includes(konu)) return null;
    const son = this.db.get<{ payload: string }>(`
      SELECT payload FROM event WHERE type = 'notification.policy_accepted'
      AND CASE WHEN json_valid(payload) THEN json_extract(payload, '$.channel') = ? ELSE 0 END
      ORDER BY id DESC LIMIT 1
    `, kanal);
    if (son === undefined) return null;
    const kabul = Kabul.safeParse(JSON.parse(son.payload) as unknown);
    if (!kabul.success || !kabul.data.olaylar.includes(konu)) return null;
    if (etkin.uyumluOlaylar !== undefined && !etkin.uyumluOlaylar.includes(konu)
      && kabul.data.config_hash.replaceAll('-', '') !== etkin.configHash) return null;
    if (!this.#ozetGecerli(kanal, kabul.data, etkin)) return null;
    return { revizyon: kabul.data.policy_revision, aliciHash: kabul.data.alici_hash.replaceAll('-', ''), kabulAni: kabul.data.ts };
  }

  /**
   * Kabulün özeti etkin özetle eşleşiyor mu. Eski biçimli kabul (tüm blok özeti) ilk eşleştiğinde
   * revizyonu daraltılmış özete kalıcı bağlanır; sonra bildirimle ilgisiz alan değişse de geçerli kalır.
   */
  #ozetGecerli(kanal: OutboxKanali, kabul: z.infer<typeof Kabul>, etkin: EtkinKanalPolitikasi): boolean {
    const hash = kabul.config_hash.replaceAll('-', '');
    if (hash === etkin.configHash) return true;
    if (etkin.uyumluHashler?.includes(hash) === true) {
      this.db.run('INSERT OR IGNORE INTO notification_policy_gecis(channel, policy_revision, config_hash) VALUES (?, ?, ?)',
        kanal, kabul.policy_revision, etkin.configHash);
      return true;
    }
    return this.db.get<{ config_hash: string }>(
      'SELECT config_hash FROM notification_policy_gecis WHERE channel = ? AND policy_revision = ?', kanal, kabul.policy_revision,
    )?.config_hash === etkin.configHash;
  }
}

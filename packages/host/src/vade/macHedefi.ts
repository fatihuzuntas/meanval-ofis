import type { VadeBildirimKonusu } from '@ofis/contracts';
import type { MacKanali } from '../bildirim/macKanali.js';
import { KasaKilitli } from '../kisisel/kasa.js';
import type { OlayYazici } from '../olayYazici.js';
import type { KanalHedefi } from '../outbox/calisan.js';
import type { OutboxDeposu } from '../outbox/depo.js';
import { aliciOzeti } from '../outbox/politika.js';

export const MAC_VADE_KONULARI = ['payment_due', 'service_expiring', 'bill_due'] as const satisfies readonly VadeBildirimKonusu[];
const konular: ReadonlySet<string> = new Set(MAC_VADE_KONULARI);

/** Kilitli kasa geçicidir (ertele, deneme harcamaz); kasa/abonelik yoksa ya da fatura kapandıysa iptal. */
function faturaIzni(kimlik: string | null, izinli: (kimlik: string) => boolean): 'var' | 'ertele' | 'iptal' {
  if (kimlik === null) return 'iptal';
  try {
    return izinli(kimlik) ? 'var' : 'iptal';
  } catch (hata) {
    if (hata instanceof KasaKilitli) return 'ertele';
    throw hata;
  }
}

export function macVadeHedefi(
  mac: MacKanali, hatirlatma: KanalHedefi, ozelVadeIzinli: (kimlik: string) => boolean, saat: () => number,
): KanalHedefi {
  return async () => {
    const temel = await hatirlatma();
    return {
      aliciHash: aliciOzeti('mac', 'yerel'),
      async gonder(kayit, mod, sinyal) {
        if (!konular.has(kayit.topic)) return temel?.gonder(kayit, mod, sinyal) ?? { durum: 'ertele' };
        if (mac.gosterildiMi(kayit.id)) return { durum: 'teslim', kanalRef: kayit.id };
        if (mod.acik || sinyal.aborted) return { durum: 'ertele' };
        if (kayit.topic === 'bill_due') {
          const izin = faturaIzni(kayit.ref_id, ozelVadeIzinli);
          if (izin !== 'var') return { durum: izin };
        }
        mac.gonder({ outboxId: kayit.id, tur: 'vade', eylemler: [] }, saat() + 24 * 60 * 60_000);
        return { durum: 'ertele' };
      },
    };
  };
}

export function macVadeSonucuBagla(mac: MacKanali, depo: OutboxDeposu, yazici: OlayYazici, saat: () => number): () => void {
  return mac.sonucDinle((id, sonuc) => {
    if (!('gosterildi' in sonuc)) return;
    const kayit = depo.al(id);
    if (kayit?.channel !== 'mac' || kayit.status !== 'bekliyor' || !konular.has(kayit.topic)) return;
    const simdi = saat();
    yazici.onayYaz({ type: 'notification.sent', ts: simdi, outboxId: id }, (db) => {
      db.run(`UPDATE notification_outbox SET status = 'gonderildi', sent_at = ?, channel_ref = ?, lease_until = NULL,
        next_attempt_at = NULL, last_error = NULL WHERE id = ? AND status = 'bekliyor'`, simdi, id, id);
    });
  });
}

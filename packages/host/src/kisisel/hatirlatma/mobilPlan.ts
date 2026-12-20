// Meanval Cep push planı için ilaç örnekleri (mobil-uygulama §9): önümüzdeki ufuktaki örnekler mevcut
// zaman hesabıyla (`sonraki`) ve tikin `olustur` çağrısıyla AYNI zamanlarda önceden açılır; tik sonra aynı
// (plan, zaman) satırını bulur (ON CONFLICT DO NOTHING), çift satır olmaz. Plan düzenlemesi önceden
// açılmış gelecek satırı `atlandi` yapar (plan.ts kaydet); kullanıcı eylemi olmayan bu satırlar geçerli
// planın zamanına düşüyorsa yeniden `planlandi` olur — önceden açma tik/Telegram davranışını değiştirmez.
import type { MacDilim } from '@ofis/contracts';
import type { Db } from '../../db.js';
import type { Kasa } from '../kasa.js';
import { bekliyorMu, bildirimAni } from './durum.js';
import { sonraki } from './plan.js';

export interface IlacPushOrnegi {
  fireId: string;
  planId: string;
  revizyon: number;
  /** Bildirim anı (ertelenmişse yeni an). */
  zaman: number;
  /** Örneğin planlı anı. */
  ornekZamani: number;
  dilim: MacDilim;
}

const GERI_BAKIS_MS = 24 * 3_600_000;

/** Plan düzenlemesiyle (kullanıcı eylemi olmadan) atlanmış gelecek örneği geçerli planla yeniden açar. */
function sistemAtlamasiniGeriAl(db: Db, planId: string, zaman: number, simdi: number): void {
  db.run(`
    UPDATE reminder_fire SET status = 'planlandi', revision = revision + 1, snooze_count = 0, next_notify_at = NULL,
      plan_slot = (SELECT slot FROM reminder_plan WHERE id = reminder_fire.plan_id),
      plan_saglik_enc = (SELECT saglik_enc FROM reminder_plan WHERE id = reminder_fire.plan_id)
    WHERE plan_id = ? AND scheduled_for = ? AND scheduled_for > ? AND status = 'atlandi' AND acted_at IS NULL
  `, planId, zaman, simdi);
}

/**
 * Etkin planların `simdi..simdi+ufukMs` örneklerini açar ve bekleyenleri döndürür. `db` kasa
 * veritabanıdır (reminder_fire ile aynı); verilmezse geri alma yapılmaz.
 */
export function ilacOrnekleriniAc(
  kasa: Pick<Kasa, 'hatirlatma'>, simdi: number, ufukMs: number, db?: Db,
): IlacPushOrnegi[] {
  const { plan, durum } = kasa.hatirlatma();
  const bitis = simdi + ufukMs;
  const takvimler = plan.takvimler().filter((p) => p.etkin && p.zamanlama !== undefined);
  const dilimler = new Map<string, MacDilim>();
  for (const p of takvimler) {
    const z = p.zamanlama;
    if (z === undefined) continue;
    dilimler.set(p.id, p.dilim);
    const zamanlar: number[] = [];
    // Tik ile aynı dizi: sonraki(z, eşik), sonraki(z, önceki + 1) ...
    for (let zaman = sonraki(z, Math.max(simdi, z.baslangic ?? p.olusturuldu)); zaman <= bitis; zaman = sonraki(z, zaman + 1)) {
      zamanlar.push(zaman);
    }
    durum.olustur(p.id, zamanlar);
    if (db !== undefined) db.tx(() => { for (const zaman of zamanlar) sistemAtlamasiniGeriAl(db, p.id, zaman, simdi); });
  }
  return durum.liste(simdi - GERI_BAKIS_MS).flatMap((o) => {
    const dilim = dilimler.get(o.planId);
    const an = bildirimAni(o);
    if (dilim === undefined || an <= simdi || an > bitis || !bekliyorMu(o)) return [];
    return [{ fireId: o.id, planId: o.planId, revizyon: o.revizyon, zaman: an, ornekZamani: o.zaman, dilim }];
  }).sort((a, b) => a.zaman - b.zaman);
}

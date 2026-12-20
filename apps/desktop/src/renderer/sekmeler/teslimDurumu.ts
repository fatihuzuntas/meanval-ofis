// Teslim paneli saf mantığı (plan §21.3 son paragraf): olay akışından outbox durumları.
// Dört ayrı durum vardır: hazırlandı · gönderildi · teslim belirsiz · başarısız. Exactly-once iddiası yok.
import type { KayitliOlay } from '@ofis/contracts';

export type TeslimDurumu = 'hazirlandi' | 'gonderildi' | 'belirsiz' | 'basarisiz';

export interface TeslimKaydi {
  outboxId: string;
  durum: TeslimDurumu;
  /** Yeniden deneme sayısı ve hata türü (retry/failed olaylarından). */
  sayi?: number;
  tur?: string;
  ts: number;
}

export const TESLIM_ETIKETLERI: Readonly<Record<TeslimDurumu, string>> = {
  hazirlandi: 'Hazırlandı',
  gonderildi: 'Gönderildi',
  belirsiz: 'Teslim belirsiz',
  basarisiz: 'Başarısız',
};

const TUR_DURUMLARI: Readonly<Record<string, TeslimDurumu>> = {
  'notification.queued': 'hazirlandi',
  'notification.sent': 'gonderildi',
  'notification.retry': 'belirsiz',
  'notification.failed': 'basarisiz',
};

function alan(olay: KayitliOlay): Record<string, unknown> {
  return olay as unknown as Record<string, unknown>;
}

/** Olayları kimlik sırasıyla işler; bir bildirimin son olayı durumunu belirler. */
export function teslimKayitlari(olaylar: readonly KayitliOlay[]): TeslimKaydi[] {
  const harita = new Map<string, TeslimKaydi>();
  for (const olay of [...olaylar].sort((a, b) => a.id - b.id)) {
    const durum = TUR_DURUMLARI[olay.type];
    const a = alan(olay);
    const outboxId = a['outboxId'];
    if (durum === undefined || typeof outboxId !== 'string') continue;
    const kayit: TeslimKaydi = { outboxId, durum, ts: olay.ts };
    if (typeof a['sayi'] === 'number') kayit.sayi = a['sayi'];
    if (typeof a['tur'] === 'string') kayit.tur = a['tur'];
    harita.set(outboxId, kayit);
  }
  return [...harita.values()].sort((x, y) => y.ts - x.ts);
}

export function teslimOzeti(kayitlar: readonly TeslimKaydi[]): Record<TeslimDurumu, number> {
  const ozet: Record<TeslimDurumu, number> = { hazirlandi: 0, gonderildi: 0, belirsiz: 0, basarisiz: 0 };
  for (const k of kayitlar) ozet[k.durum] += 1;
  return ozet;
}

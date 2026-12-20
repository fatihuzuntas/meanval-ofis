// Showcase ödeme yazma uçları (SÖZLEŞME-Y): bakım dönem alacağı, ödendi (v6: döviz alacağının TL tahsilatı), bölme ve
// açık alacak silme.
import { FinansTarihSemasi as Gun, karsilikKurus, KurE4Semasi, OdemeSilmeSebebiSemasi, OdemeTuruSemasi } from '@ofis/contracts';
import { z } from 'zod';
import { DEFTER_TUTAR_UST_KURUS, Id, Makbuz, MutationKeySemasi, Revizyon } from './defterYazmaSemasi.js';
import { TAHSILAT_KAYNAKLARI } from './kesitSemasi.js';

const Kurus = z.int().positive().max(DEFTER_TUTAR_UST_KURUS);
const Para = z.enum(['TRY', 'USD', 'EUR']);
const Dekont = z.string().min(1).max(120).nullable();
const Istek = { mutation_key: MutationKeySemasi, expected_revision: Revizyon };
const Donem = { period_start: Gun, period_end: Gun };
const Alacak = { id: Id, revision: Revizyon, amount_minor: Kurus };

export const BakimAlacagiIstegiSemasi = z.strictObject({ ...Istek, period_end: Gun, amount_minor: Kurus });
/**
 * Showcase `settlementSemasi`: alınan TL, kur (10^4), bülten günü, kaynak ve karşılık. `covered_minor` =
 * `karsilikKurus(amount_minor, fx_rate_e4)`; `tam` alacağı kapatır, `kismi` satırı karşılığa indirip kalanı yeni satıra böler.
 */
export const TahsilatSemasi = z.strictObject({
  amount_minor: Kurus, currency: z.literal('TRY'), fx_rate_e4: KurE4Semasi, fx_rate_date: Gun,
  fx_source: z.enum(TAHSILAT_KAYNAKLARI), covered_minor: Kurus, mode: z.enum(['tam', 'kismi']),
}).refine((t) => karsilikKurus(t.amount_minor, t.fx_rate_e4) === t.covered_minor,
  { message: 'Karşılık alınan TL ve kurla uyuşmuyor', path: ['covered_minor'] });
export const OdendiIstegiSemasi = z.strictObject({ ...Istek, paid_date: Gun, collection_ref: Dekont, settlement: TahsilatSemasi.optional() });
export const BolIstegiSemasi = z.strictObject({ ...Istek, first_amount_minor: Kurus });
/** Showcase `reason`: kırpılmış 3–500 karakter. */
export const OdemeSilIstegiSemasi = z.strictObject({ ...Istek, reason: OdemeSilmeSebebiSemasi });

export const BakimAlacagiMakbuzuSemasi = Makbuz(z.strictObject({
  service: z.strictObject({ ...Alacak, ...Donem, period_start: Gun.nullable() }),
  payment: z.strictObject({ ...Alacak, ...Donem, currency: Para, due_date: Gun }),
  period_index: z.int().positive(), advanced: z.boolean(),
}));
export const OdendiMakbuzuSemasi = Makbuz(z.strictObject({
  payment: z.strictObject({ ...Alacak, amount_minor: z.int().nonnegative(), currency: Para, status: z.literal('odendi'), paid_date: Gun, collection_ref: Dekont }),
  /** Yalnız tahsilatlı istekte: istek yankısı; `remainder` yalnız `kismi`'de dolu. */
  settlement: TahsilatSemasi.optional(),
  remainder: z.strictObject(Alacak).nullable().optional(),
}));
export const BolMakbuzuSemasi = Makbuz(z.strictObject({
  payment: z.strictObject(Alacak), remainder: z.strictObject(Alacak), total_minor: Kurus, currency: Para,
}));
/** Silinen satırın görüntüsü ve sebep (makbuzda denetim kaydı). */
export const OdemeSilMakbuzuSemasi = Makbuz(z.strictObject({
  payment: z.strictObject({
    id: Id, deleted: z.literal(true), previous_status: z.enum(['bekliyor', 'gecikti']),
    amount_minor: z.int().min(0).max(DEFTER_TUTAR_UST_KURUS).nullable(), currency: Para, due_date: Gun,
    kind: OdemeTuruSemasi, service_id: Id.nullable(),
  }),
  reason: OdemeSilmeSebebiSemasi,
}));

export type BakimAlacagiIstegi = z.infer<typeof BakimAlacagiIstegiSemasi>;
export type OdendiIstegi = z.infer<typeof OdendiIstegiSemasi>;
export type Tahsilat = z.infer<typeof TahsilatSemasi>;
export type BolIstegi = z.infer<typeof BolIstegiSemasi>;
export type BakimAlacagiMakbuzu = z.infer<typeof BakimAlacagiMakbuzuSemasi>;
export type OdendiMakbuzu = z.infer<typeof OdendiMakbuzuSemasi>;
export type BolMakbuzu = z.infer<typeof BolMakbuzuSemasi>;
export type OdemeSilIstegi = z.infer<typeof OdemeSilIstegiSemasi>;
export type OdemeSilMakbuzu = z.infer<typeof OdemeSilMakbuzuSemasi>;

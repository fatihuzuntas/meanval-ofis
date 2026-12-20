// Showcase fatura yazma uçları (SÖZLEŞME-F, `ledger:write`) istek ve yanıt şemaları. Gövdeler katıdır;
// ortak fixture'lar `test/showcase/fixtures/ledger-yazma/invoice-*.json` altındadır. GİB entegrasyonu yok.
import { FaturaBelgeNoSemasi, FaturaBelgeTuruSemasi, FaturaEttnSemasi, FinansTarihSemasi as Gun } from '@ofis/contracts';
import { z } from 'zod';
import { Id, Makbuz, MutationKeySemasi, Revizyon } from './defterYazmaSemasi.js';

export const FATURA_ODEME_AZAMI = 50;
// Fatura toplamı birden çok alacağın toplamıdır: ödeme satırı üst sınırı değil, güvenli tamsayı sınırı (Showcase `safe()`).
const Kurus = z.int().positive();
const Para = z.enum(['TRY', 'USD', 'EUR']);
const Istek = { mutation_key: MutationKeySemasi, expected_revision: Revizyon };
// Kod noktası sayılır: Showcase DB `char_length` ≥ 3 ister, UTF-16 uzunluğu emojide yanıltır.
const Gerekce = z.string().trim().min(3).max(500).refine((s) => [...s].length >= 3);
const Kdv = { vat_rate_bp: z.int().min(0).max(10_000).nullable(), vat_amount_minor: z.int().min(0).nullable() };
const Satir = z.strictObject({ id: Id, revision: Revizyon });

export const FaturaTaslakIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi, customer_id: Id, type: FaturaBelgeTuruSemasi, currency: Para, total_minor: Kurus,
  payments: z.array(z.strictObject({ id: Id, expected_revision: Revizyon })).min(1).max(FATURA_ODEME_AZAMI)
    .refine((d) => new Set(d.map((o) => o.id)).size === d.length),
  note: z.string().min(1).max(500).nullable(),
});
export const FaturaKesildiIstegiSemasi = z.strictObject({
  ...Istek, type: FaturaBelgeTuruSemasi, invoice_no: FaturaBelgeNoSemasi, invoice_date: Gun, ettn: FaturaEttnSemasi.nullable(), ...Kdv,
});
export const FaturaIptalIstegiSemasi = z.strictObject({ ...Istek, reason: Gerekce });
export const FaturaMuafIstegiSemasi = z.discriminatedUnion('exempt', [
  z.strictObject({ ...Istek, exempt: z.literal(true), reason: Gerekce }),
  z.strictObject({ ...Istek, exempt: z.literal(false) }),
]);
/** `mutation_key`'siz muafiyet gövdesi (Onay kutusu kaydı). */
export const FaturaMuafGovdesiSemasi = z.discriminatedUnion('exempt', [
  z.strictObject({ expected_revision: Revizyon, exempt: z.literal(true), reason: Gerekce }),
  z.strictObject({ expected_revision: Revizyon, exempt: z.literal(false) }),
]);

export const FaturaTaslakMakbuzuSemasi = Makbuz(z.strictObject({
  invoice: z.strictObject({
    id: Id, revision: Revizyon, status: z.literal('taslak'), type: FaturaBelgeTuruSemasi, currency: Para, total_minor: Kurus,
    customer_id: Id,
  }),
  payments: z.array(Satir).min(1).max(FATURA_ODEME_AZAMI),
}));
export const FaturaKesildiMakbuzuSemasi = Makbuz(z.strictObject({
  invoice: z.strictObject({
    id: Id, revision: Revizyon, status: z.literal('kesildi'), type: FaturaBelgeTuruSemasi, invoice_no: FaturaBelgeNoSemasi,
    invoice_date: Gun, ettn: FaturaEttnSemasi.nullable(), currency: Para, total_minor: Kurus, ...Kdv,
  }),
}));
export const FaturaIptalMakbuzuSemasi = Makbuz(z.strictObject({
  invoice: z.strictObject({ id: Id, revision: Revizyon, status: z.literal('iptal'), previous_status: z.enum(['taslak', 'kesildi']) }),
  released_payments: z.array(Satir).max(FATURA_ODEME_AZAMI),
}));
export const FaturaMuafMakbuzuSemasi = Makbuz(z.strictObject({
  payment: z.strictObject({ id: Id, revision: Revizyon, invoice_exempt: z.boolean() }),
}));

export type FaturaTaslakIstegi = z.infer<typeof FaturaTaslakIstegiSemasi>;
export type FaturaKesildiIstegi = z.infer<typeof FaturaKesildiIstegiSemasi>;
export type FaturaIptalIstegi = z.infer<typeof FaturaIptalIstegiSemasi>;
export type FaturaMuafIstegi = z.infer<typeof FaturaMuafIstegiSemasi>;
export type FaturaTaslakMakbuzu = z.infer<typeof FaturaTaslakMakbuzuSemasi>;
export type FaturaKesildiMakbuzu = z.infer<typeof FaturaKesildiMakbuzuSemasi>;
export type FaturaIptalMakbuzu = z.infer<typeof FaturaIptalMakbuzuSemasi>;
export type FaturaMuafMakbuzu = z.infer<typeof FaturaMuafMakbuzuSemasi>;

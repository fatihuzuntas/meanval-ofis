// Showcase defter yazma uçları (SÖZLEŞME-W/F/P, `ledger:write`) istek ve yanıt şemaları. Gövdeler katıdır
// (bilinmeyen alan sunucuda 400); iki repoda ortak fixture'lar `test/showcase/fixtures/ledger-yazma/` altındadır.
import {
  FinansTarihSemasi, HesapSahibiSemasi, HizmetTuruSemasi, MusteriDurumuSemasi, MusteriIliskisiSemasi, OdeyenSemasi,
  YansitmaKipiSemasi,
} from '@ofis/contracts';
import { z } from 'zod';

export const DEFTER_YAZMA_YOLLARI = {
  changeset: '/api/office/v1/ledger/changesets',
  hizmetEkle: '/api/office/v1/ledger/services',
  hizmetGuncelle: (id: string): string => `/api/office/v1/ledger/services/${id}`,
  bakimAlacagiAc: (id: string): string => `/api/office/v1/ledger/services/${id}/maintenance-periods`,
  odendi: (id: string): string => `/api/office/v1/ledger/payments/${id}/paid`,
  bol: (id: string): string => `/api/office/v1/ledger/payments/${id}/split`,
  bitis: (id: string): string => `/api/office/v1/ledger/services/${id}/expiry`,
  faturaTaslak: '/api/office/v1/ledger/invoices',
  faturaKesildi: (id: string): string => `/api/office/v1/ledger/invoices/${id}/issue`,
  faturaIptal: (id: string): string => `/api/office/v1/ledger/invoices/${id}/cancel`,
  faturaMuaf: (id: string): string => `/api/office/v1/ledger/payments/${id}/invoice-exempt`,
  teklifTaslak: '/api/office/v1/ledger/proposals',
  teklifTaksit: (id: string): string => `/api/office/v1/ledger/proposals/${id}/installments`,
  odemeSil: (id: string): string => `/api/office/v1/ledger/payments/${id}/delete`,
  teklifGuncelle: (id: string): string => `/api/office/v1/ledger/proposals/${id}`,
} as const;

/** Küçük harf UUID (sözleşme §2.1). */
export const Id = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
export const DEFTER_TUTAR_UST_KURUS = 10_000_000_000_000;
const An = z.iso.datetime({ precision: 3 });
export const Revizyon = z.int().min(1);
export const MutationKeySemasi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{7,199}$/);
export const BitisKaynagiSemasi = z.enum(['elle', 'rdap', 'whois', 'panel', 'fatura']);
const KAYIT_ANAHTARI = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// Showcase `ledger-yazma-schema.ts` ve `intake-schema.ts` ile birebir (sayısal TLD yok; slug'da ardışık tire yok).
const FQDN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Sunucu gövde sınırı (UTF-8 bayt); aşan gövde onay açılmadan reddedilir. */
export const DEFTER_GOVDE_AZAMI_BAYT = 64 * 1024;
export const govdeSigarMi = (g: unknown): boolean => Buffer.byteLength(JSON.stringify(g), 'utf8') <= DEFTER_GOVDE_AZAMI_BAYT;

const HizmetAlanlari = {
  type: HizmetTuruSemasi,
  label: z.string().min(1).max(300).nullable(),
  provider: z.string().min(1).max(200).nullable(),
  identifier: z.string().min(1).max(253).refine((s) => s === s.toLowerCase()).nullable(),
  anchor_date: FinansTarihSemasi.nullable().optional(),
  included_until: FinansTarihSemasi.nullable().optional(),
  period_start: FinansTarihSemasi.nullable(),
  period_end: FinansTarihSemasi,
  period_years: z.int().min(1).max(100),
  amount_minor: z.int().min(0).max(DEFTER_TUTAR_UST_KURUS).nullable(),
  currency: z.enum(['TRY', 'USD', 'EUR']),
  account_owner: HesapSahibiSemasi,
  payer: OdeyenSemasi,
  charge_mode: YansitmaKipiSemasi,
  is_active: z.boolean(),
  expiry_source: BitisKaynagiSemasi.nullable(),
  expiry_verified_at: An.nullable(),
  notes: z.string().max(2000).nullable(),
};

/** Showcase `hizmetAlanSorunlari` ile aynı kurallar; burada yalnız gönderilen alanlar denetlenir. Showcase güncellemede
 *  birleşik satırı (`{...mevcut, ...set}`) da denetler (ör. tanımlayıcısı boş alan adı 400 `invalid_request`);
 *  o denetimin yerel karşılığı `eksik/onizleme.ts`'tedir. */
function hizmetAlanlariniDogrula(h: { type?: string | undefined; identifier?: string | null | undefined;
  expiry_source?: string | null | undefined; expiry_verified_at?: string | null | undefined;
  anchor_date?: string | null | undefined; included_until?: string | null | undefined }, ctx: z.RefinementCtx): void {
  if (h.type !== undefined && h.type !== 'bakim' && (h.anchor_date != null || h.included_until != null)) {
    for (const path of ['anchor_date', 'included_until'] as const) {
      if (h[path] != null) ctx.addIssue({ code: 'custom', message: 'Alan yalnız bakım satırında olabilir', path: [path] });
    }
  }
  if (h.type === 'alan_adi' && h.identifier !== undefined && (h.identifier === null || !FQDN.test(h.identifier))) {
    ctx.addIssue({ code: 'custom', message: 'Alan adı hizmetinde geçerli FQDN zorunlu', path: ['identifier'] });
  }
  if (h.expiry_source === null && h.expiry_verified_at != null) {
    ctx.addIssue({ code: 'custom', message: 'Kaynaksız doğrulama anı olamaz', path: ['expiry_verified_at'] });
  }
}

export const HizmetOlusturSemasi = z.strictObject(HizmetAlanlari).superRefine(hizmetAlanlariniDogrula);
export const HizmetDegisikligiSemasi = z.strictObject(HizmetAlanlari).partial().superRefine((s, ctx) => {
  if (Object.keys(s).length === 0) ctx.addIssue({ code: 'custom', message: 'En az bir alan' });
  hizmetAlanlariniDogrula(s, ctx);
});

const MusteriSecimi = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('existing'), id: Id, expected_revision: Revizyon,
    set: z.strictObject({
      relationship: MusteriIliskisiSemasi.nullable().optional(),
      annual_fee_deferral: z.strictObject({
        until: FinansTarihSemasi, reason: z.string().trim().min(3).max(500),
      }).nullable().optional(),
      status: MusteriDurumuSemasi.optional(),
    }).refine((s) => s.relationship !== undefined || s.annual_fee_deferral !== undefined || s.status !== undefined).optional(),
  }),
  z.strictObject({
    mode: z.literal('new'), slug: z.string().max(100).regex(SLUG), name: z.string().min(1).max(300),
    company: z.string().min(1).max(300).nullable(), relationship: MusteriIliskisiSemasi,
  }),
]);

const HizmetIslemi = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('create'), key: z.string().regex(KAYIT_ANAHTARI), service: HizmetOlusturSemasi }),
  z.strictObject({ op: z.literal('update'), id: Id, expected_revision: Revizyon, set: HizmetDegisikligiSemasi }),
]);

export const ChangesetIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi,
  customer: MusteriSecimi,
  services: z.array(HizmetIslemi).max(50),
}).superRefine((g, ctx) => {
  const setVar = g.customer.mode === 'existing' && g.customer.set !== undefined;
  if (g.services.length === 0 && !setVar) ctx.addIssue({ code: 'custom', message: 'Boş değişiklik seti', path: ['services'] });
  const anahtarlar = g.services.flatMap((s) => (s.op === 'create' ? [s.key] : []));
  if (new Set(anahtarlar).size !== anahtarlar.length) ctx.addIssue({ code: 'custom', message: 'Yinelenen anahtar', path: ['services'] });
});

export const HizmetEkleIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi, customer_id: Id, customer_expected_revision: Revizyon, service: HizmetOlusturSemasi,
});
export const HizmetGuncelleIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi, expected_revision: Revizyon, set: HizmetDegisikligiSemasi,
});
export const BitisIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi, expected_revision: Revizyon, period_end: FinansTarihSemasi,
  expiry_source: BitisKaynagiSemasi, verified_at: An,
});

export const Makbuz = <T extends z.ZodType>(sonuc: T) => z.strictObject({
  replay: z.boolean(), mutation_key: MutationKeySemasi, receipt_id: Id, created_at: An, result: sonuc, request_id: Id,
});

/** `pasif` yazımında müşteride kalan etkin hizmet ya da açık alacak; yazımı engellemez. */
export const MusteriUyarisiSemasi = z.enum(['active_services_remain', 'open_payments_remain']);
export const ChangesetMakbuzuSemasi = Makbuz(z.strictObject({
  customer: z.strictObject({ id: Id, created: z.boolean(), revision: Revizyon }),
  services: z.array(z.strictObject({ op: z.enum(['create', 'update']), key: z.string().nullable(), id: Id, revision: Revizyon })).max(50),
  warnings: z.array(MusteriUyarisiSemasi).min(1).max(2).optional(),
}));
export const HizmetEkleMakbuzuSemasi = Makbuz(z.strictObject({
  customer_id: Id, service: z.strictObject({ id: Id, revision: Revizyon }),
}));
export const HizmetGuncelleMakbuzuSemasi = Makbuz(z.strictObject({ service: z.strictObject({ id: Id, revision: Revizyon }) }));
export const BitisMakbuzuSemasi = Makbuz(z.strictObject({
  service_id: Id, previous_period_end: FinansTarihSemasi, period_end: FinansTarihSemasi, expiry_source: BitisKaynagiSemasi,
  expiry_verified_at: An, revision: Revizyon, changed: z.boolean(),
}));

/** SÖZLEŞME-W §2.5 hata kodları; listede olmayan kod `crm_http_hatasi` sayılır (sunucu metni taşınmaz). */
export const DEFTER_HATA_KODLARI: ReadonlySet<string> = new Set([
  'invalid_json', 'invalid_request', 'missing_token', 'invalid_token', 'insufficient_scope', 'customer_not_found',
  'service_not_found', 'revision_conflict', 'mutation_payload_conflict', 'slug_conflict', 'identifier_conflict',
  'open_payment_exists', 'customer_archived', 'payload_too_large', 'ownership_invalid', 'service_customer_mismatch',
  'service_inactive', 'expiry_confirm_not_allowed', 'verified_at_out_of_range', 'rate_limited', 'internal_error',
  'db_unavailable', 'transient_conflict', 'office_auth_misconfigured',
  'payment_not_found', 'maintenance_period_exists', 'not_maintenance_service', 'anchor_missing',
  'period_not_on_anchor', 'period_out_of_window', 'period_included', 'relationship_not_direct', 'payment_not_open',
  'amount_missing', 'paid_date_out_of_range', 'split_amount_invalid', 'included_not_on_anchor', 'anchor_immutable',
  'maintenance_service_exists', 'deferral_out_of_range', 'currency_unsupported',
  // SÖZLEŞME-F (fatura).
  'invoice_not_found', 'payment_already_invoiced', 'payment_invoice_exempt', 'payment_not_exempt', 'invoice_not_draft',
  'invoice_already_cancelled', 'invoice_no_conflict', 'invoice_ettn_conflict', 'payment_customer_mismatch',
  'invoice_currency_mismatch', 'invoice_total_mismatch', 'invoice_date_out_of_range',
  // SÖZLEŞME-P (ek iş teklifi ve taksit).
  'proposal_not_found', 'pricing_ref_conflict', 'parent_customer_mismatch', 'parent_not_main', 'parent_not_accepted',
  'proposal_not_accepted', 'proposal_installments_exist', 'proposal_total_missing', 'proposal_currency_mismatch',
  'installment_total_mismatch', 'due_date_out_of_range',
  // Ödeme silme.
  'payment_proposal_linked', 'payment_has_splits',
  // SÖZLEŞME-Y v6 (TL tahsilat).
  'settlement_same_currency', 'settlement_mismatch', 'settlement_out_of_range', 'fx_date_out_of_range',
]);

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const TEKLIF_DURUMU = /^(?:taslak|gonderildi|kabul|red)$/;
/** Hata başına izinli `details` alanları ve değer biçimleri (UUID, revizyon, varlık türü). */
const AYRINTI_ALANLARI: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  customer_not_found: { id: UUID },
  service_not_found: { id: UUID },
  payment_not_found: { id: UUID },
  maintenance_period_exists: { payment_id: UUID },
  maintenance_service_exists: { service_id: UUID },
  revision_conflict: { entity: /^(?:customer|service|payment|invoice|proposal)$/, id: UUID, current_revision: /^[1-9]\d{0,9}$/ },
  mutation_payload_conflict: { receipt_id: UUID },
  slug_conflict: { existing_customer_id: UUID },
  identifier_conflict: { service_id: UUID },
  open_payment_exists: { service_id: UUID },
  invoice_not_found: { id: UUID },
  payment_already_invoiced: { payment_id: UUID, invoice_id: UUID },
  payment_invoice_exempt: { payment_id: UUID },
  invoice_not_draft: { status: /^(?:taslak|kesildi|iptal)$/ },
  invoice_no_conflict: { invoice_id: UUID },
  invoice_ettn_conflict: { invoice_id: UUID },
  payment_customer_mismatch: { payment_id: UUID },
  invoice_currency_mismatch: { payment_id: UUID },
  proposal_not_found: { id: UUID },
  pricing_ref_conflict: { proposal_id: UUID },
  parent_not_accepted: { current_status: TEKLIF_DURUMU },
  proposal_not_accepted: { current_status: TEKLIF_DURUMU },
  proposal_installments_exist: { proposal_id: UUID },
  payment_proposal_linked: { payment_id: UUID, proposal_id: UUID },
  payment_has_splits: { payment_id: UUID, split_id: UUID },
};

/** Yalnız izinli kod için izinli ve biçimi doğrulanan ayrıntılar; başka hiçbir sunucu metni geçmez. */
export function hataAyrintisiSec(kod: string, ayrinti: Readonly<Record<string, string>> | undefined): Record<string, string> | undefined {
  const izinli = AYRINTI_ALANLARI[kod];
  if (izinli === undefined || ayrinti === undefined) return undefined;
  const secilen = Object.entries(izinli).flatMap(([ad, desen]) => {
    const d = ayrinti[ad];
    return d !== undefined && desen.test(d) ? [[ad, d] as const] : [];
  });
  return secilen.length === 0 ? undefined : Object.fromEntries(secilen);
}

/** Hata gövdesi: `details` değerleri hep dizge; `issues` yalnız yol ve kod (değer yansıtılmaz). */
export const DefterHatasiSemasi = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  request_id: Id.optional(),
  issues: z.array(z.object({ path: z.string().max(200), code: z.string().max(64) })).max(100).optional(),
  details: z.record(z.string().max(64), z.string().max(200)).optional(),
});

export type HizmetOlustur = z.infer<typeof HizmetOlusturSemasi>;
export type HizmetDegisikligi = z.infer<typeof HizmetDegisikligiSemasi>;
export type ChangesetIstegi = z.infer<typeof ChangesetIstegiSemasi>;
export type HizmetEkleIstegi = z.infer<typeof HizmetEkleIstegiSemasi>;
export type HizmetGuncelleIstegi = z.infer<typeof HizmetGuncelleIstegiSemasi>;
export type BitisIstegi = z.infer<typeof BitisIstegiSemasi>;
export type ChangesetMakbuzu = z.infer<typeof ChangesetMakbuzuSemasi>;
export type HizmetEkleMakbuzu = z.infer<typeof HizmetEkleMakbuzuSemasi>;
export type HizmetGuncelleMakbuzu = z.infer<typeof HizmetGuncelleMakbuzuSemasi>;
export type BitisMakbuzu = z.infer<typeof BitisMakbuzuSemasi>;
export type DefterHatasi = z.infer<typeof DefterHatasiSemasi>;
export type MusteriUyarisi = z.infer<typeof MusteriUyarisiSemasi>;

// Showcase tam kesit ucu (`GET /api/office/v1/ledger`, şema sürümü 1–6) yanıtının zod 4 karşılığı.
// Showcase tarafı zod 3 ile aynı sözleşmeyi yazar; iki repoda ortak fixture bayt bayt aynıdır.
// `counts` dizi uzunluklarına, her `customer_id` müşterilere, her dolu `service_id` hizmetlere bağlı olmalı.
// Sürüm 2 revizyon, tanımlayıcı ve bitiş kaynağı taşır; çözülen kesitte sürüm 1 bu alanları null alır.
// Sürüm 4 faturaları ve ödemenin fatura bağını taşır; eski sürümde `invoices` ve yeni ödeme alanları yoktur.
// Sürüm 5 teklif türünü, üst teklifi, fiyat kararı bağını, teklif revizyonunu ve ödemenin teklif bağını taşır.
// Sürüm 6 site kararı bağını (`sk-`, ana teklif) ve döviz alacağının TL tahsilatını (tutar, kur, bülten, kaynak) taşır.
import {
  FaturaBelgeNoSemasi, FaturaBelgeTuruSemasi, FaturaDurumuSemasi, FaturaEttnSemasi, FINANS_PARA_BIRIMLERI, FinansTarihSemasi, HesapSahibiSemasi, HizmetTuruSemasi, MusteriIliskisiSemasi, MusteriKimligiSemasi,
  KurE4Semasi, OdemeDurumuSemasi, OdemeTuruSemasi, OdeyenSemasi, TeklifDurumuSemasi, TeklifTuruSemasi, YansitmaKipiSemasi,
} from '@ofis/contracts';
import { z } from 'zod';

export const KESIT_DIZI_AZAMI = 5000;
export const KESIT_YOLU = '/api/office/v1/ledger';

const Kimlik = MusteriKimligiSemasi;
const An = z.iso.datetime({ precision: 3 });
const Kurus = z.int().min(0).max(10_000_000_000_000);
const Para = z.string().regex(/^[A-Z]{3}$/);

const Musteri = z.strictObject({
  id: Kimlik,
  slug: z.string().max(100).nullable(),
  name: z.string().max(300),
  company: z.string().max(300).nullable(),
  status: z.string().min(1).max(40),
  relationship: MusteriIliskisiSemasi.nullable(),
  archived_at: An.nullable(),
  created_at: An.nullable(),
  updated_at: An.nullable(),
});

const Hizmet = z.strictObject({
  id: Kimlik,
  customer_id: Kimlik,
  type: HizmetTuruSemasi,
  label: z.string().max(300).nullable(),
  provider: z.string().max(200).nullable(),
  period_start: FinansTarihSemasi.nullable(),
  period_end: FinansTarihSemasi,
  period_years: z.int().min(1).max(100),
  amount_minor: Kurus.nullable(),
  currency: Para,
  account_owner: HesapSahibiSemasi,
  payer: OdeyenSemasi,
  charge_mode: YansitmaKipiSemasi,
  is_active: z.boolean(),
  created_at: An.nullable(),
  updated_at: An.nullable(),
});

const Odeme = z.strictObject({
  id: Kimlik,
  customer_id: Kimlik,
  service_id: Kimlik.nullable(),
  description: z.string().max(500),
  status: OdemeDurumuSemasi,
  due_date: FinansTarihSemasi,
  paid_date: FinansTarihSemasi.nullable(),
  amount_minor: Kurus.nullable(),
  currency: Para,
  created_at: An.nullable(),
});

const Teklif = z.strictObject({
  id: Kimlik,
  customer_id: Kimlik,
  title: z.string().max(300),
  status: TeklifDurumuSemasi,
  total_minor: Kurus.nullable(),
  currency: Para,
  valid_until: FinansTarihSemasi.nullable(),
  created_at: An.nullable(),
  updated_at: An.nullable(),
});

const Sayi = z.int().nonnegative();
const Revizyon = z.int().min(1);

const MusteriV2 = Musteri.extend({ revision: Revizyon });
const HizmetV2 = Hizmet.extend({
  revision: Revizyon,
  identifier: z.string().min(1).max(253).regex(/^[^A-Z]*$/).nullable(),
  expiry_source: z.enum(['elle', 'rdap', 'whois', 'panel', 'fatura']).nullable(),
  expiry_verified_at: An.nullable(),
});

const KesitGovdesi = z.strictObject({
  schema_version: z.literal(1),
  snapshot_at: An,
  content_hash: z.string().regex(/^[0-9a-f]{64}$/),
  counts: z.strictObject({ customers: Sayi, services: Sayi, payments: Sayi, proposals: Sayi }),
  customers: z.array(Musteri).max(KESIT_DIZI_AZAMI),
  services: z.array(Hizmet).max(KESIT_DIZI_AZAMI),
  payments: z.array(Odeme).max(KESIT_DIZI_AZAMI),
  proposals: z.array(Teklif).max(KESIT_DIZI_AZAMI),
  request_id: Kimlik,
});

const KesitGovdesiV2 = KesitGovdesi.extend({
  schema_version: z.literal(2),
  customers: z.array(MusteriV2).max(KESIT_DIZI_AZAMI),
  services: z.array(HizmetV2).max(KESIT_DIZI_AZAMI),
});

const MusteriV3 = MusteriV2.extend({
  annual_fee_deferred_until: FinansTarihSemasi.nullable(),
  annual_fee_deferral_reason: z.string().max(500).nullable(),
});
const HizmetV3 = HizmetV2.extend({ identifier: z.string().nullable(), anchor_date: FinansTarihSemasi.nullable(), included_until: FinansTarihSemasi.nullable() });
const OdemeV3 = Odeme.extend({
  kind: OdemeTuruSemasi, period_start: FinansTarihSemasi.nullable(), period_end: FinansTarihSemasi.nullable(),
  revision: Revizyon, split_from_id: Kimlik.nullable(), collection_ref: z.string().min(1).max(120).nullable(),
});
const KesitGovdesiV3 = KesitGovdesiV2.extend({
  schema_version: z.literal(3),
  customers: z.array(MusteriV3).max(KESIT_DIZI_AZAMI),
  services: z.array(HizmetV3).max(KESIT_DIZI_AZAMI),
  payments: z.array(OdemeV3).max(KESIT_DIZI_AZAMI),
});

// Showcase üreticisiyle aynı sınırlar: normalize numara, küçük harf ETTN, üç para birimi, güvenli tamsayı toplam.
const Fatura = z.strictObject({
  id: Kimlik,
  customer_id: Kimlik,
  type: FaturaBelgeTuruSemasi,
  status: FaturaDurumuSemasi,
  invoice_no: FaturaBelgeNoSemasi.nullable(),
  invoice_date: FinansTarihSemasi.nullable(),
  ettn: FaturaEttnSemasi.nullable(),
  currency: z.enum(FINANS_PARA_BIRIMLERI),
  total_minor: z.int().min(1),
  vat_rate_bp: z.int().min(0).max(10_000).nullable(),
  vat_amount_minor: z.int().min(0).nullable(),
  note: z.string().min(1).max(500).nullable(),
  revision: Revizyon,
  cancelled_at: An.nullable(),
  cancel_reason: z.string().min(3).max(500).nullable(),
  created_at: An,
  updated_at: An,
});
const OdemeV4 = OdemeV3.extend({
  invoice_id: Kimlik.nullable(), invoice_exempt_reason: z.string().max(500).nullable(), invoice_exempt_at: An.nullable(),
});
const KesitGovdesiV4 = KesitGovdesiV3.extend({
  schema_version: z.literal(4),
  counts: z.strictObject({ customers: Sayi, services: Sayi, payments: Sayi, proposals: Sayi, invoices: Sayi }),
  payments: z.array(OdemeV4).max(KESIT_DIZI_AZAMI),
  invoices: z.array(Fatura).max(KESIT_DIZI_AZAMI),
});

/** Fiyat kararı bağı (`fiyat_karari.ref`); Showcase'te opak. */
export const FIYAT_REF_DESENI = /^fk-[0-9a-f]{32}$/;
const TeklifV5 = Teklif.extend({
  kind: TeklifTuruSemasi, parent_proposal_id: Kimlik.nullable(), pricing_ref: z.string().regex(FIYAT_REF_DESENI).nullable(),
  revision: Revizyon,
});
const OdemeV5 = OdemeV4.extend({ proposal_id: Kimlik.nullable() });
const KesitGovdesiV5 = KesitGovdesiV4.extend({
  schema_version: z.literal(5),
  payments: z.array(OdemeV5).max(KESIT_DIZI_AZAMI),
  proposals: z.array(TeklifV5).max(KESIT_DIZI_AZAMI),
});

/** Site fiyat kararı bağı (`site_fiyat_karari.ref`); ana teklifte. */
export const SITE_REF_DESENI = /^sk-[0-9a-f]{32}$/;
/** v6 teklif bağı: ek iş (`fk-`) ya da site (`sk-`) kararı. */
export const PRICING_REF_DESENI = /^(fk|sk)-[0-9a-f]{32}$/;
/** Showcase `fx_source`: TCMB Döviz Satış ya da elle girilen kur. */
export const TAHSILAT_KAYNAKLARI = ['tcmb_satis', 'elle'] as const;
const TeklifV6 = TeklifV5.extend({ pricing_ref: z.string().regex(PRICING_REF_DESENI).nullable() });
const OdemeV6 = OdemeV5.extend({
  settled_minor: Kurus.nullable(), settled_currency: z.literal('TRY').nullable(), fx_rate_e4: KurE4Semasi.nullable(),
  fx_rate_date: FinansTarihSemasi.nullable(), fx_source: z.enum(TAHSILAT_KAYNAKLARI).nullable(),
});
const KesitGovdesiV6 = KesitGovdesiV5.extend({
  schema_version: z.literal(6),
  payments: z.array(OdemeV6).max(KESIT_DIZI_AZAMI),
  proposals: z.array(TeklifV6).max(KESIT_DIZI_AZAMI),
});

type V3 = z.infer<typeof KesitGovdesiV3>;
type V4 = z.infer<typeof KesitGovdesiV4>;
type V5 = z.infer<typeof KesitGovdesiV5>;
type V6 = z.infer<typeof KesitGovdesiV6>;
type Govde = z.infer<typeof KesitGovdesi> | z.infer<typeof KesitGovdesiV2> | V3 | V4 | V5 | V6;
type V6Odemesi = V6['payments'][number];

/** Tahsilat alanları birlikte dolu ya da boş; dolu satır ödenmiş döviz alacağıdır (Showcase `payments_tahsilat_check`). */
function tahsilatBozuk(o: V6Odemesi): boolean {
  const alanlar = [o.settled_minor, o.settled_currency, o.fx_rate_e4, o.fx_rate_date, o.fx_source];
  const dolu = alanlar.filter((a) => a !== null).length;
  if (dolu === 0) return false;
  return dolu !== alanlar.length || o.status !== 'odendi' || o.currency === 'TRY' || o.settled_minor === 0;
}

/** Sayım, kimlik tekilliği ve bağ bütünlüğü; ilk ihlalin yolu döner, yoksa null. */
function butunlukIhlali(k: Govde): string | null {
  const faturali = k.schema_version === 4 || k.schema_version === 5 || k.schema_version === 6;
  const faturalar = faturali ? k.invoices : [];
  const diziler = { customers: k.customers, services: k.services, payments: k.payments, proposals: k.proposals, invoices: faturalar };
  for (const [ad, dizi] of Object.entries(diziler) as [keyof typeof diziler, readonly { id: string }[]][]) {
    if (ad === 'invoices' && !faturali) continue;
    if ((k.counts as Partial<Record<keyof typeof diziler, number>>)[ad] !== dizi.length) return `counts.${ad}`;
    if (new Set(dizi.map((s) => s.id.toLowerCase())).size !== dizi.length) return `${ad}.id`;
  }
  const musteriler = new Set(k.customers.map((m) => m.id));
  const hizmetler = new Set(k.services.map((h) => h.id));
  for (const [ad, dizi] of [['services', k.services], ['payments', k.payments], ['proposals', k.proposals], ['invoices', faturalar]] as const) {
    if (dizi.some((s) => !musteriler.has(s.customer_id))) return `${ad}.customer_id`;
  }
  if (k.payments.some((o) => o.service_id !== null && !hizmetler.has(o.service_id))) return 'payments.service_id';
  if (faturali) {
    // Dolu bağ, kesitteki iptal olmayan ve aynı müşterinin faturasını göstermeli.
    const gecerli = new Map(faturalar.filter((f) => f.status !== 'iptal').map((f) => [f.id, f.customer_id]));
    if (k.payments.some((o) => o.invoice_id !== null && gecerli.get(o.invoice_id) !== o.customer_id)) return 'payments.invoice_id';
  }
  if (k.schema_version === 5 || k.schema_version === 6) {
    // Üst teklif ve ödemenin teklif bağı kesitteki aynı müşterinin teklifini göstermeli.
    const teklifler = new Map(k.proposals.map((t) => [t.id, t.customer_id]));
    if (k.proposals.some((t) => t.parent_proposal_id !== null
      && (t.parent_proposal_id === t.id || teklifler.get(t.parent_proposal_id) !== t.customer_id))) return 'proposals.parent_proposal_id';
    if (k.payments.some((o) => o.proposal_id !== null && teklifler.get(o.proposal_id) !== o.customer_id)) return 'payments.proposal_id';
  }
  if (k.schema_version === 6 && k.payments.some(tahsilatBozuk)) return 'payments.settled_minor';
  return null;
}

type V2 = z.infer<typeof KesitGovdesiV2>;
type V2Hizmeti = V2['services'][number];
type Bos<T> = { [A in keyof T]: null };
const BOS_MUSTERI_V2: Bos<Pick<V2['customers'][number], 'revision'>> = { revision: null };
const BOS_HIZMET_V2: Bos<Pick<V2Hizmeti, 'revision' | 'identifier' | 'expiry_source' | 'expiry_verified_at'>> = {
  revision: null, identifier: null, expiry_source: null, expiry_verified_at: null,
};

const BOS_MUSTERI_V3 = { annual_fee_deferred_until: null, annual_fee_deferral_reason: null } as const;
const BOS_HIZMET_V3 = { anchor_date: null, included_until: null } as const;
const BOS_ODEME_V3 = {
  kind: null, period_start: null, period_end: null, revision: null, split_from_id: null, collection_ref: null,
} as const;

type BosOdemeV4 = { [A in 'invoice_id' | 'invoice_exempt_reason' | 'invoice_exempt_at']?: null };
type BosOdemeV5 = { proposal_id?: null };
type BosOdemeV6 = { [A in 'settled_minor' | 'settled_currency' | 'fx_rate_e4' | 'fx_rate_date' | 'fx_source']?: null };
type BosTeklifV5 = { [A in 'kind' | 'parent_proposal_id' | 'pricing_ref' | 'revision']?: null };

/**
 * Eski kesitlerde gönderilmeyen alanlar null olarak saklanır. Sürüm 4 alanları (fatura dizisi, ödemenin fatura
 * bağı) eski sürümde yoktur, okuyan taraf boş/null sayar: v3 kesit yeniden gönderildiğinde katı v3 şeması bozulmasın.
 */
export interface ShowcaseKesit extends Omit<V3, 'schema_version' | 'counts' | 'customers' | 'services' | 'payments' | 'proposals'> {
  schema_version: 1 | 2 | 3 | 4 | 5 | 6;
  counts: V3['counts'] & { invoices?: number };
  customers: (V3['customers'][number] | (V2['customers'][number] & typeof BOS_MUSTERI_V3)
    | (z.infer<typeof Musteri> & typeof BOS_MUSTERI_V2 & typeof BOS_MUSTERI_V3))[];
  services: (V3['services'][number] | (V2Hizmeti & typeof BOS_HIZMET_V3)
    | (z.infer<typeof Hizmet> & typeof BOS_HIZMET_V2 & typeof BOS_HIZMET_V3))[];
  payments: (V6Odemesi | (V5['payments'][number] & BosOdemeV6) | (V4['payments'][number] & BosOdemeV5 & BosOdemeV6)
    | (V3['payments'][number] & BosOdemeV4 & BosOdemeV5 & BosOdemeV6)
    | (z.infer<typeof Odeme> & typeof BOS_ODEME_V3 & BosOdemeV4 & BosOdemeV5 & BosOdemeV6))[];
  proposals: (V6['proposals'][number] | (z.infer<typeof Teklif> & BosTeklifV5))[];
  invoices?: V4['invoices'];
}

function normalize(k: Govde): ShowcaseKesit {
  if (k.schema_version === 3 || k.schema_version === 4 || k.schema_version === 5 || k.schema_version === 6) return k;
  return {
    ...k,
    customers: k.schema_version === 2 ? k.customers.map((m) => ({ ...m, ...BOS_MUSTERI_V3 }))
      : k.customers.map((m) => ({ ...m, ...BOS_MUSTERI_V2, ...BOS_MUSTERI_V3 })),
    services: k.schema_version === 2 ? k.services.map((h) => ({ ...h, ...BOS_HIZMET_V3 }))
      : k.services.map((h) => ({ ...h, ...BOS_HIZMET_V2, ...BOS_HIZMET_V3 })),
    payments: k.payments.map((o) => ({ ...o, ...BOS_ODEME_V3 })),
  };
}

export const ShowcaseKesitSemasi = z.discriminatedUnion('schema_version', [
  KesitGovdesi, KesitGovdesiV2, KesitGovdesiV3, KesitGovdesiV4, KesitGovdesiV5, KesitGovdesiV6,
])
  .superRefine((k, ctx) => {
    const yol = butunlukIhlali(k);
    if (yol !== null) ctx.addIssue({ code: 'custom', message: 'Kesit bütünlüğü bozuk', path: yol.split('.') });
  })
  .transform(normalize);

export type ShowcaseKesitMusterisi = ShowcaseKesit['customers'][number];
export type ShowcaseKesitHizmeti = ShowcaseKesit['services'][number];
export type ShowcaseKesitOdemesi = ShowcaseKesit['payments'][number];
export type ShowcaseKesitTeklifi = ShowcaseKesit['proposals'][number];
export type ShowcaseKesitFaturasi = V4['invoices'][number];
export type ShowcaseKesitV4Odemesi = V4['payments'][number];
export type ShowcaseKesitV5Teklifi = V5['proposals'][number];
export type ShowcaseKesitV6Odemesi = V6Odemesi;

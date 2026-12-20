// Showcase teklif yazma uçları (SÖZLEŞME-P, `ledger:write`) istek ve yanıt şemaları: P1 teklif taslağı (ek iş `fk-`
// ya da üst teklifsiz ana teklif `sk-`, kesit v6), P2 kabul edilmiş teklife taksit. Gövdeler katıdır; ortak fixture'lar `test/showcase/fixtures/ledger-yazma/`
// altında (`proposal-*`, `installments-*`). Taslak her zaman `taslak` açılır; gövdede durum ya da yayın yok.
// Teklif güncelleme (`proposals/{id}`) bedel, para birimi, geçerlilik ve durumu yazar; `kabul` müşteriyi aktif yapar.
import { FinansTarihSemasi as Gun, TeklifDurumuSemasi, TeklifTuruSemasi } from '@ofis/contracts';
import { z } from 'zod';
import { DEFTER_TUTAR_UST_KURUS, Id, Makbuz, MutationKeySemasi, Revizyon } from './defterYazmaSemasi.js';
import { FIYAT_REF_DESENI, PRICING_REF_DESENI, SITE_REF_DESENI } from './kesitSemasi.js';

export const TEKLIF_BOLUM_AZAMI = 50;
export const TEKLIF_TAKSIT_AZAMI = 36;
const Para = z.enum(['TRY', 'USD', 'EUR']);
const TaksitAnahtari = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
const Kurus = z.int().min(1).max(Number.MAX_SAFE_INTEGER);
// Showcase `baslik`: yalnız boşluktan oluşan başlık reddedilir.
const Baslik = z.string().min(1).max(300).refine((m) => m.trim() !== '');

const TaslakOrtak = {
  mutation_key: MutationKeySemasi,
  customer_id: Id,
  customer_expected_revision: Revizyon,
  title: Baslik,
  description_html: z.string().max(100_000).nullable(),
  sections: z.array(z.strictObject({ title: Baslik })).max(TEKLIF_BOLUM_AZAMI),
  total_minor: z.int().min(1).max(DEFTER_TUTAR_UST_KURUS),
  currency: Para,
  valid_until: Gun.nullable(),
};

/** Ek iş taslağı: fiyat kararı (`fk-`), üst teklif isteğe bağlı. */
export const EkIsTaslakIstegiSemasi = z.strictObject({
  ...TaslakOrtak, kind: z.literal('ek_is'), parent_proposal_id: Id.nullable(), pricing_ref: z.string().regex(FIYAT_REF_DESENI),
});
/** Ana teklif taslağı: site kararı (`sk-`), üst teklif yok. */
export const AnaTaslakIstegiSemasi = z.strictObject({
  ...TaslakOrtak, kind: z.literal('ana'), parent_proposal_id: z.null(), pricing_ref: z.string().regex(SITE_REF_DESENI),
});
/** P1 gövdesi (Showcase `proposalDraftIstekSemasi` ile aynı ayrık birleşim). */
export const TeklifTaslakBirlesimSemasi = z.discriminatedUnion('kind', [EkIsTaslakIstegiSemasi, AnaTaslakIstegiSemasi]);

export const TeklifTaksitIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi,
  expected_revision: Revizyon,
  currency: Para,
  total_minor: Kurus,
  installments: z.array(z.strictObject({
    key: TaksitAnahtari, amount_minor: Kurus, due_date: Gun, description: z.string().max(500).nullable(),
  })).min(1).max(TEKLIF_TAKSIT_AZAMI),
}).superRefine((g, ctx) => {
  if (new Set(g.installments.map((t) => t.key)).size !== g.installments.length) {
    ctx.addIssue({ code: 'custom', message: 'Yinelenen taksit anahtarı', path: ['installments'] });
  }
  if (g.installments.reduce((t, x) => t + x.amount_minor, 0) !== g.total_minor) {
    ctx.addIssue({ code: 'custom', message: 'Taksit toplamı teklif bedeline eşit değil', path: ['total_minor'] });
  }
});

export const TeklifTaslakMakbuzuSemasi = Makbuz(z.strictObject({
  customer_id: Id,
  proposal: z.strictObject({
    id: Id, revision: Revizyon, status: z.literal('taslak'), kind: z.enum(['ana', 'ek_is']), parent_proposal_id: Id.nullable(),
    total_minor: Kurus, currency: Para, pricing_ref: z.string().regex(PRICING_REF_DESENI),
  }),
}));

export const TeklifTaksitMakbuzuSemasi = Makbuz(z.strictObject({
  customer_id: Id,
  proposal: z.strictObject({
    id: Id, revision: Revizyon, status: z.literal('kabul'), kind: TeklifTuruSemasi, total_minor: Kurus, currency: Para,
  }),
  payments: z.array(z.strictObject({
    key: TaksitAnahtari, id: Id, revision: Revizyon, amount_minor: Kurus, due_date: Gun,
  })).min(1).max(TEKLIF_TAKSIT_AZAMI),
}));

/** Boş `set` reddedilir; başlık, açıklama ve bölümler bu uçta değişmez. */
export const TeklifGuncelleIstegiSemasi = z.strictObject({
  mutation_key: MutationKeySemasi,
  expected_revision: Revizyon,
  set: z.strictObject({
    total_minor: z.int().min(1).max(DEFTER_TUTAR_UST_KURUS).optional(),
    currency: Para.optional(),
    valid_until: Gun.nullable().optional(),
    status: TeklifDurumuSemasi.optional(),
  }).refine((s) => Object.keys(s).length > 0),
});

export const TeklifGuncelleMakbuzuSemasi = Makbuz(z.strictObject({
  customer: z.strictObject({ id: Id, revision: Revizyon, activated: z.boolean() }),
  proposal: z.strictObject({
    id: Id, revision: Revizyon, status: TeklifDurumuSemasi, previous_status: z.string().min(1).max(64),
    total_minor: z.int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(), currency: Para, valid_until: Gun.nullable(),
  }),
}));

export type EkIsTaslakIstegi = z.infer<typeof EkIsTaslakIstegiSemasi>;
export type AnaTaslakIstegi = z.infer<typeof AnaTaslakIstegiSemasi>;
export type TeklifTaslakIstegi = z.infer<typeof TeklifTaslakBirlesimSemasi>;
export type TeklifTaksitIstegi = z.infer<typeof TeklifTaksitIstegiSemasi>;
export type TeklifTaslakMakbuzu = z.infer<typeof TeklifTaslakMakbuzuSemasi>;
export type TeklifTaksitMakbuzu = z.infer<typeof TeklifTaksitMakbuzuSemasi>;
export type TeklifGuncelleIstegi = z.infer<typeof TeklifGuncelleIstegiSemasi>;
export type TeklifGuncelleMakbuzu = z.infer<typeof TeklifGuncelleMakbuzuSemasi>;

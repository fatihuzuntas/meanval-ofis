import { OneriGirdisiSemasi, TeklifTuruSemasi } from '@ofis/contracts';
import { z } from 'zod';
import { IpcHatasi } from '../ipc/tipler.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../showcase/defterYazma.js';
import {
  ChangesetIstegiSemasi, DEFTER_YAZMA_YOLLARI, HizmetEkleIstegiSemasi, HizmetGuncelleIstegiSemasi,
} from '../showcase/defterYazmaSemasi.js';
import {
  FaturaIptalIstegiSemasi, FaturaKesildiIstegiSemasi, FaturaMuafGovdesiSemasi, FaturaTaslakIstegiSemasi,
} from '../showcase/faturaYazmaSemasi.js';
import {
  BakimAlacagiIstegiSemasi, BolIstegiSemasi, OdemeSilIstegiSemasi, OdendiIstegiSemasi,
} from '../showcase/odemeYazmaSemasi.js';
import { AnaTaslakIstegiSemasi, EkIsTaslakIstegiSemasi, TeklifGuncelleIstegiSemasi } from '../showcase/teklifYazmaSemasi.js';

const Bag = { hedef: z.string(), ozet: z.string() };
const Hizmet = { ...Bag, hizmetId: z.string() };
const Odeme = { ...Bag, odemeId: z.string() };
const Fatura = { ...Bag, faturaId: z.string() };
const Revizyon = z.int().positive();
// P2 gövdesi (SÖZLEŞME-P); tam şema toplam eşitliğini istemcide yeniden denetler.
const TaksitGovdesi = z.strictObject({
  expected_revision: Revizyon, currency: z.enum(['TRY', 'USD', 'EUR']), total_minor: z.int().positive(),
  installments: z.array(z.strictObject({
    key: z.string(), amount_minor: z.int().positive(), due_date: z.string(), description: z.string().nullable(),
  })).min(1).max(36),
});
export const ProjeOdendiGovdesiSemasi = OdendiIstegiSemasi.omit({ mutation_key: true, settlement: true });

export const HazirDisIstekSemasi = z.discriminatedUnion('tur', [
  z.strictObject({
    tur: z.literal('bitis'), ...Hizmet,
    govde: z.strictObject({
      expected_revision: Revizyon, period_end: z.string(), expiry_source: z.enum(['rdap', 'whois']), verified_at: z.string(),
    }),
  }),
  z.strictObject({
    tur: z.literal('sahiplik'), ...Hizmet,
    govde: z.strictObject({
      expected_revision: Revizyon,
      set: z.union([z.strictObject({ payer: z.literal('biz') }), z.strictObject({ account_owner: z.literal('biz') })]),
    }),
  }),
  z.strictObject({ tur: z.literal('bakim_satiri'), ...Bag,
    govde: HizmetEkleIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('erteleme'), ...Bag,
    govde: z.strictObject({ customer: ChangesetIstegiSemasi.shape.customer, services: ChangesetIstegiSemasi.shape.services }) }),
  // Eksikler düzeltme kartı: müşteri başına tek atomik changeset (ilişki + güncellemeler + yeni hizmetler).
  z.strictObject({ tur: z.literal('kayit_changeset'), ...Bag,
    govde: z.strictObject({ customer: ChangesetIstegiSemasi.shape.customer, services: ChangesetIstegiSemasi.shape.services }) }),
  // Eksikler işlem kartları.
  z.strictObject({ tur: z.literal('odeme_sil'), ...Odeme, govde: OdemeSilIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('teklif_guncelle'), ...Bag, teklifId: z.string(), musteriId: z.string(),
    govde: TeklifGuncelleIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('proje_taksit'), ...Bag, teklifId: z.string(), musteriId: z.string(),
    teklifTuru: TeklifTuruSemasi, govde: TaksitGovdesi }),
  z.strictObject({ tur: z.literal('proje_odendi'), ...Odeme, govde: ProjeOdendiGovdesiSemasi }),
  z.strictObject({ tur: z.literal('bakim_duzelt'), ...Hizmet,
    govde: HizmetGuncelleIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('bakim_alacagi'), ...Hizmet, govde: BakimAlacagiIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('odendi'), ...Odeme, govde: OdendiIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('bol'), ...Odeme, govde: BolIstegiSemasi.omit({ mutation_key: true }) }),
  // Fatura (SÖZLEŞME-F): taslak ana alacak kimliğini taşır; gövde bütün alacakları ve revizyonlarını.
  z.strictObject({ tur: z.literal('fatura_taslak'), ...Odeme, govde: FaturaTaslakIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('fatura_kesildi'), ...Fatura, govde: FaturaKesildiIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('fatura_iptal'), ...Fatura, govde: FaturaIptalIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('fatura_muaf'), ...Odeme, govde: FaturaMuafGovdesiSemasi }),
  // P1 teklif taslağı, P2 kabul edilmiş teklife taksit.
  z.strictObject({ tur: z.literal('ek_is_teklifi'), ...Bag, kararRef: z.string(), govde: EkIsTaslakIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('ana_teklif'), ...Bag, kararRef: z.string(), govde: AnaTaslakIstegiSemasi.omit({ mutation_key: true }) }),
  z.strictObject({ tur: z.literal('teklif_taksidi'), ...Bag, teklifId: z.string(), musteriId: z.string(), govde: TaksitGovdesi }),
  // Toplu "fatura gerekmez": alacaklar sıralı tek tek yazılır (`topluGonder.ts`); gövde her alacakta aynı.
  z.strictObject({
    tur: z.literal('fatura_toplu_muaf'), ...Bag,
    kalemler: z.array(z.strictObject({ odemeId: z.string(), expected_revision: Revizyon })).min(1).max(50),
    govde: z.strictObject({ exempt: z.literal(true), reason: z.string() }),
  }),
]);

export const HazirIstekSemasi = z.discriminatedUnion('tur', [
  HazirDisIstekSemasi,
  z.strictObject({
    tur: z.literal('fiyat'), hizmetId: z.string(),
    govde: z.strictObject({
      expected_revision: Revizyon, donemBaslangic: z.string(), donemBitis: z.string(), tutar: z.int().positive(),
      paraBirimi: z.string(), kaynak: z.enum(['onceki_yil', 'satir', 'elle', 'tarife']),
    }),
  }),
  // Yerel katalog onayı (approval `plan`): onayda öneri sürümü etkin olur.
  z.strictObject({ tur: z.literal('katalog'), govde: z.strictObject({ surum: z.int().positive(), ozet: z.string() }) }),
  // Yerel site fiyat kararı: Showcase'e gitmez, onayda karar `onaylandi` olur.
  z.strictObject({
    tur: z.literal('site_fiyat'), govde: z.strictObject({ ref: z.string(), tutar: z.int().positive(), faturali: z.boolean() }),
  }),
]);

export type HazirIstek = z.infer<typeof HazirIstekSemasi>;
export type HazirDisIstek = z.infer<typeof HazirDisIstekSemasi>;
export type OneriDefteri = Pick<DefterYazmaIstemcisi, 'hedef' | 'bitis' | 'hizmetGuncelle'>
  & Partial<Pick<DefterYazmaIstemcisi, 'changeset' | 'hizmetEkle' | 'bakimAlacagiAc' | 'odendi' | 'bol'
    | 'faturaTaslak' | 'faturaKesildi' | 'faturaIptal' | 'faturaMuaf' | 'teklifTaslak' | 'teklifTaksit' | 'odemeSil'
    | 'teklifGuncelle'>>;

const FATURA_ISTEKLERI: ReadonlySet<string> = new Set(['fatura_taslak', 'fatura_kesildi', 'fatura_iptal', 'fatura_muaf', 'fatura_toplu_muaf']);
export const faturaIstegiMi = (i: HazirIstek): boolean => FATURA_ISTEKLERI.has(i.tur);
const FIYAT_ISTEKLERI: ReadonlySet<string> = new Set(['ek_is_teklifi', 'ana_teklif', 'teklif_taksidi', 'katalog', 'site_fiyat']);
export const fiyatIstegiMi = (i: HazirIstek): boolean => FIYAT_ISTEKLERI.has(i.tur);
const KAYIT_ISTEKLERI: ReadonlySet<string> = new Set(['kayit_changeset', 'odeme_sil', 'teklif_guncelle', 'proje_taksit', 'proje_odendi']);
/** Eksikler kartlarından gelen istek (önizleme `eksik/onizleme.ts` `kayitOnizle`). */
export const kayitIstegiMi = (i: HazirIstek): boolean => KAYIT_ISTEKLERI.has(i.tur);
/** Showcase'e giden istek; `fiyat` (bakım), `katalog` ve `site_fiyat` yereldir. */
export const disIstekMi = (i: HazirIstek): i is HazirDisIstek => i.tur !== 'fiyat' && i.tur !== 'katalog' && i.tur !== 'site_fiyat';

const KayitliIstek = z.object({ istek: HazirIstekSemasi, girdi: OneriGirdisiSemasi.optional() });

export function kayitliIstekOku(json: string | null): z.infer<typeof KayitliIstek> {
  try {
    const d = KayitliIstek.safeParse(JSON.parse(json ?? 'null'));
    if (d.success) return d.data;
  } catch {
    // Bozuk kayıt bayat sayılır.
  }
  throw new IpcHatasi('onizleme_bayat', 'Önizlemeyi yenileyin');
}

export function istekYolu(i: HazirIstek): string {
  const y = DEFTER_YAZMA_YOLLARI;
  switch (i.tur) {
    case 'fiyat': return 'fiyat_onayi';
    case 'katalog': return 'katalog_onayi';
    case 'site_fiyat': return 'site_fiyat_onayi';
    case 'fatura_toplu_muaf': return 'fatura_toplu_muaf';
    case 'bitis': return y.bitis(i.hizmetId);
    case 'sahiplik':
    case 'bakim_duzelt': return y.hizmetGuncelle(i.hizmetId);
    case 'bakim_satiri': return y.hizmetEkle;
    case 'erteleme':
    case 'kayit_changeset': return y.changeset;
    case 'bakim_alacagi': return y.bakimAlacagiAc(i.hizmetId);
    case 'odendi':
    case 'proje_odendi': return y.odendi(i.odemeId);
    case 'bol': return y.bol(i.odemeId);
    case 'fatura_taslak': return y.faturaTaslak;
    case 'fatura_kesildi': return y.faturaKesildi(i.faturaId);
    case 'fatura_iptal': return y.faturaIptal(i.faturaId);
    case 'fatura_muaf': return y.faturaMuaf(i.odemeId);
    case 'ek_is_teklifi':
    case 'ana_teklif': return y.teklifTaslak;
    case 'teklif_taksidi':
    case 'proje_taksit': return y.teklifTaksit(i.teklifId);
    case 'odeme_sil': return y.odemeSil(i.odemeId);
    case 'teklif_guncelle': return y.teklifGuncelle(i.teklifId);
  }
}

export interface RevizyonHedefi { tablo: string; id: string; revizyon: number }

/** İsteğin dayandığı yansıma satırları ve beklenen revizyonları; taslak faturada her alacak. Hedef yoksa null. */
export function revizyonHedefleri(i: HazirIstek): RevizyonHedefi[] | null {
  switch (i.tur) {
    case 'bakim_satiri': return [{ tablo: 'musteri_yansima', id: i.govde.customer_id, revizyon: i.govde.customer_expected_revision }];
    case 'erteleme': return i.govde.customer.mode === 'existing'
      ? [{ tablo: 'musteri_yansima', id: i.govde.customer.id, revizyon: i.govde.customer.expected_revision }] : null;
    // Yeni müşteride dayanılan satır yok; mevcut müşteride müşteri ve her güncellenen hizmet.
    case 'kayit_changeset': return i.govde.customer.mode === 'existing'
      ? [{ tablo: 'musteri_yansima', id: i.govde.customer.id, revizyon: i.govde.customer.expected_revision },
        ...i.govde.services.flatMap((h) => (h.op === 'update' ? [{ tablo: 'hizmet_yansima', id: h.id, revizyon: h.expected_revision }] : []))]
      : [];
    case 'odendi':
    case 'proje_odendi':
    case 'bol':
    case 'odeme_sil':
    case 'fatura_muaf': return [{ tablo: 'odeme_yansima', id: i.odemeId, revizyon: i.govde.expected_revision }];
    case 'fatura_toplu_muaf': return i.kalemler.map((k) => ({ tablo: 'odeme_yansima', id: k.odemeId, revizyon: k.expected_revision }));
    case 'fatura_taslak': return i.govde.payments.map((o) => ({ tablo: 'odeme_yansima', id: o.id, revizyon: o.expected_revision }));
    case 'fatura_kesildi':
    case 'fatura_iptal': return [{ tablo: 'fatura_yansima', id: i.faturaId, revizyon: i.govde.expected_revision }];
    case 'ek_is_teklifi':
    case 'ana_teklif': return [{ tablo: 'musteri_yansima', id: i.govde.customer_id, revizyon: i.govde.customer_expected_revision }];
    case 'teklif_taksidi':
    case 'proje_taksit':
    case 'teklif_guncelle': return [{ tablo: 'teklif_yansima', id: i.teklifId, revizyon: i.govde.expected_revision }];
    case 'katalog':
    case 'site_fiyat': return [];
    default: return [{ tablo: 'hizmet_yansima', id: i.hizmetId, revizyon: i.govde.expected_revision }];
  }
}

export async function istekGonder(defter: OneriDefteri, i: HazirDisIstek, mutation_key: string, gecerliMi: () => boolean):
Promise<DefterSonuc<unknown>> {
  const istek = { mutation_key };
  const yok = { ok: false, kod: 'crm_erisim_yok', belirsiz: false, erisimYok: true } as const;
  switch (i.tur) {
    case 'bitis': return defter.bitis(i.hizmetId, { ...istek, ...i.govde }, gecerliMi);
    case 'sahiplik':
    case 'bakim_duzelt': return defter.hizmetGuncelle(i.hizmetId, { ...istek, ...i.govde }, gecerliMi);
    case 'bakim_satiri': return defter.hizmetEkle?.({ ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'erteleme':
    case 'kayit_changeset': return defter.changeset?.({ ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'bakim_alacagi': return defter.bakimAlacagiAc?.(i.hizmetId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'odendi':
    case 'proje_odendi': return defter.odendi?.(i.odemeId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'bol': return defter.bol?.(i.odemeId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'fatura_taslak': return defter.faturaTaslak?.({ ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'fatura_kesildi': return defter.faturaKesildi?.(i.faturaId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'fatura_iptal': return defter.faturaIptal?.(i.faturaId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'fatura_muaf': return defter.faturaMuaf?.(i.odemeId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'ek_is_teklifi':
    case 'ana_teklif': return defter.teklifTaslak?.({ ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'teklif_taksidi': return defter.teklifTaksit?.(i.teklifId, { ...istek, ...i.govde }, gecerliMi, { musteriId: i.musteriId, tur: 'ek_is' }) ?? yok;
    case 'proje_taksit': return defter.teklifTaksit?.(i.teklifId, { ...istek, ...i.govde }, gecerliMi, { musteriId: i.musteriId, tur: i.teklifTuru }) ?? yok;
    case 'odeme_sil': return defter.odemeSil?.(i.odemeId, { ...istek, ...i.govde }, gecerliMi) ?? yok;
    case 'teklif_guncelle': return defter.teklifGuncelle?.(i.teklifId, { ...istek, ...i.govde }, gecerliMi, i.musteriId) ?? yok;
    // Toplu istek tek çağrıyla gitmez; uygulayıcı `topluGonder`'e devreder.
    case 'fatura_toplu_muaf': return { ok: false, kod: 'toplu_istek', belirsiz: false, erisimYok: false };
  }
}

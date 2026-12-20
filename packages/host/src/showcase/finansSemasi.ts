// Showcase S7 §6 VM yanıtı; ofisin hesaplama görünümünden bağımsızdır.
import { createHash } from 'node:crypto';
import {
  FinansTarihSemasi, HizmetTuruSemasi, ShowcaseFinansOzetiSemasi,
  type ShowcaseDomain, type ShowcaseFinansOzeti, type ShowcaseHizmet,
} from '@ofis/contracts';
import { z } from 'zod';

const Dilim = z.enum(['gecikmis', 'bugun', '1_7', '8_30']);
const Id = z.string().min(1);
const Kalem = {
  source_id: Id, customer_id: Id, customer_name: z.string(), label: z.string(),
  due_date: FinansTarihSemasi, days_left: z.int(), window: Dilim,
  amount: z.number().nullable(), currency: z.string(), service_id: Id.nullable(),
  linked_payment_ids: z.array(Id), in_totals: z.boolean(), domain_expiry_date: FinansTarihSemasi.nullable(),
};
export const ShowcaseFinansYanitSemasi = z.object({
  request_id: z.uuid(), schema_version: z.literal(1), as_of: z.iso.datetime(),
  timezone: z.literal('Europe/Istanbul'), business_date: FinansTarihSemasi, windows: z.array(Dilim),
  payments: z.array(z.object({
    ...Kalem, source: z.literal('payment'), service_type: z.null(),
    status: z.enum(['bekliyor', 'gecikti']), stored_status: z.enum(['bekliyor', 'gecikti']),
  })),
  services: z.array(z.object({
    ...Kalem, source: z.literal('service'), service_type: z.string(),
    status: z.string(), stored_status: z.null(),
  })),
  totals: z.record(Dilim, z.object({
    TRY: z.number(), USD: z.number(), EUR: z.number(),
    missing_amount: z.int(), other_currency: z.int(), items: z.int(),
  })),
  warnings: z.array(z.object({
    code: z.enum(['domain_date_mismatch', 'domain_match_required']), customer_id: Id,
    service_id: Id.nullable(), service_period_end: FinansTarihSemasi.nullable(),
    domain_expiry_date: FinansTarihSemasi,
  })),
});
export type ShowcaseFinansYaniti = z.infer<typeof ShowcaseFinansYanitSemasi>;

export function finansYanitiniDonustur(yanit: ShowcaseFinansYaniti): ShowcaseFinansOzeti | null {
  const para = (k: { amount: number | null; currency: string }) =>
    /^[A-Z]{3}$/.test(k.currency)
      ? { amount: k.amount, currency: k.currency } : { amount: null, currency: 'XXX' };
  const musteri = (k: { customer_id: string; customer_name: string }) =>
    ({ customer_id: k.customer_id, customer_name: k.customer_name.trim().slice(0, 300) || 'Müşteri' });
  const payments = yanit.payments.map(k => ({
    ...musteri(k), ...para(k), id: k.source_id, label: k.label.trim().slice(0, 300) || 'Taksit',
    due_date: k.due_date, status: k.stored_status, service_id: k.service_id,
  }));
  const services: ShowcaseHizmet[] = [];
  let bilinmeyenHizmet: ShowcaseFinansOzeti['bilinmeyen_hizmet'];
  for (const k of yanit.services) {
    const tur = HizmetTuruSemasi.safeParse(k.service_type);
    if (!tur.success) {
      bilinmeyenHizmet ??= { kaynakId: k.source_id.slice(0, 200), musteriId: k.customer_id.slice(0, 200) };
      continue;
    }
    services.push({
      ...musteri(k), ...para(k), id: k.source_id, type: tur.data, label: k.label.slice(0, 300),
      period_end: k.due_date, is_active: true, domain_expiry_date: k.domain_expiry_date,
      linked_payment_ids: k.linked_payment_ids, in_totals: k.in_totals,
    });
  }
  const hizmetler = new Set(services.map(k => k.id));
  const adlar = new Map([...payments, ...services].map(k => [k.customer_id, k.customer_name]));
  const domains: ShowcaseDomain[] = [];
  const domainUyarilari = new Map<string, ShowcaseFinansYaniti['warnings'][number]>();
  for (const u of yanit.warnings) {
    if (u.code === 'domain_date_mismatch' && u.service_id !== null && hizmetler.has(u.service_id)) continue;
    const anahtar = JSON.stringify([u.customer_id, u.domain_expiry_date, u.service_id, u.service_period_end, u.code]);
    domainUyarilari.set(anahtar, u);
  }
  for (const [anahtar, u] of [...domainUyarilari].sort(([a], [b]) => (a < b ? -1 : Number(a > b)))) {
    // Kimlik yalnız uyarının kendi içeriğinden türer (bulgu 12); eski kimlik `domainKimlikleriniKoru` ile.
    const id = `proje-alan-adi-v2:${createHash('sha256').update(anahtar).digest('base64url')}`;
    domains.push({
      id, customer_id: u.customer_id,
      customer_name: adlar.get(u.customer_id) ?? 'Müşteri', domain: null,
      domain_expiry_date: u.domain_expiry_date,
      ...(u.service_period_end !== null ? { hizmet_bitis_tarihi: u.service_period_end } : {}),
      ...(u.code === 'domain_match_required' ? { eslestirme_gerekli: true } : {}),
    });
  }
  const sonuc = ShowcaseFinansOzetiSemasi.safeParse({
    as_of: yanit.as_of, business_date: yanit.business_date, payments, services, domains,
    ...(bilinmeyenHizmet === undefined ? {} : { bilinmeyen_hizmet: bilinmeyenHizmet }),
  });
  return sonuc.success ? sonuc.data : null;
}

const domainIcerigi = (d: ShowcaseDomain) =>
  JSON.stringify([d.customer_id, d.domain_expiry_date, d.hizmet_bitis_tarihi ?? null, d.eslestirme_gerekli === true]);

/**
 * Geriye uyum: önceki anlıkta eski `proje-alan-adi:<müşteri>` kimliğini taşıyan kalem, aynı içerikle
 * geldikçe o kimliği korur (mevcut teslim anahtarları eşleşir). Kimlik başka kaleme devredilmez.
 */
export function domainKimlikleriniKoru(
  ozet: ShowcaseFinansOzeti, onceki: readonly ShowcaseDomain[] | undefined,
): ShowcaseFinansOzeti {
  const eskiler = new Set((onceki ?? []).filter(d => d.id === `proje-alan-adi:${d.customer_id}`).map(domainIcerigi));
  if (eskiler.size === 0 || ozet.domains === undefined) return ozet;
  const kullanilan = new Set<string>();
  const domains = ozet.domains.map((d) => {
    const eskiId = `proje-alan-adi:${d.customer_id}`;
    if (kullanilan.has(eskiId) || !eskiler.has(domainIcerigi(d))) return d;
    kullanilan.add(eskiId);
    return { ...d, id: eskiId };
  });
  return { ...ozet, domains };
}

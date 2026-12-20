// Finans görünümü ve tek vade takvimi şemaları (plan §20.5, §21.2-§21.3, v4 §27.2, S7 §6).
// Para birimleri (TRY/USD/EUR) her zaman ayrı tutulur; kur dönüşümü ve tahmini yoktur.
import { z } from 'zod';
import { MUSTERI_FINANSI_KURUMU } from './ofisYamlKurallar.js';
import { hizmetTuruEtiketi } from './finansEtiketleri.js';
import { GizlilikSinifiSemasi } from './sunum.js';

export * from './finansEtiketleri.js';

export const FINANS_PARA_BIRIMLERI = ['TRY', 'USD', 'EUR'] as const;
export const ParaBirimiSemasi = z.enum(FINANS_PARA_BIRIMLERI);
export type ParaBirimi = z.infer<typeof ParaBirimiSemasi>;
const FinansParaBirimi = z.string().regex(/^[A-Z]{3}$/);

export const VadeDilimiSemasi = z.enum(['gecikmis', 'bugun', 'gun_1_7', 'gun_8_30', 'ileri', 'tarih_eksik']);
export type VadeDilimi = z.infer<typeof VadeDilimiSemasi>;

export const FinansDurumSemasi = z.enum(['guncel', 'eski', 'erisim_yok']);
export type FinansDurum = z.infer<typeof FinansDurumSemasi>;

export const HizmetTuruSemasi = z.enum(['alan_adi', 'sunucu', 'hosting', 'sms', 'mail', 'reklam', 'bakim', 'uygulama', 'diger']);
export type HizmetTuru = z.infer<typeof HizmetTuruSemasi>;

export const OdemeDurumuSemasi = z.enum(['bekliyor', 'odendi', 'gecikti']);
export type OdemeDurumu = z.infer<typeof OdemeDurumuSemasi>;

export const VadeKaynagiSemasi = z.enum(['payment', 'customer_service', 'project_domain', 'bill']);
export type VadeKaynagi = z.infer<typeof VadeKaynagiSemasi>;

export const VadeYonuSemasi = z.enum(['tahsil', 'yenile', 'ode']);
export type VadeYonu = z.infer<typeof VadeYonuSemasi>;
/** Hizmet yenilemesinde parayı kim öder (müşteri yansıması); belirsizse alan yok. */
export const OdemeYonuSemasi = z.enum(['tahsil_et', 'musteri_oder']);
export type OdemeYonu = z.infer<typeof OdemeYonuSemasi>;

export const OutboxKanaliSemasi = z.enum(['telegram', 'mac']);
export type OutboxKanali = z.infer<typeof OutboxKanaliSemasi>;

export const VadeBildirimKonusuSemasi = z.enum(['payment_due', 'service_expiring', 'bill_due']);
export type VadeBildirimKonusu = z.infer<typeof VadeBildirimKonusuSemasi>;

const ISO_TARIH = /^(\d{4})-(\d{2})-(\d{2})$/;

function gecerliTakvimTarihiMi(deger: string): boolean {
  const m = ISO_TARIH.exec(deger);
  if (!m) return false;
  const y = Number(m[1]);
  const a = Number(m[2]);
  const g = Number(m[3]);
  const t = new Date(Date.UTC(y, a - 1, g));
  return t.getUTCFullYear() === y && t.getUTCMonth() === a - 1 && t.getUTCDate() === g;
}

/** Takvim tarihi: YYYY-MM-DD (tarih-only; saat dilimi dönüşümü uygulanmaz). */
export const FinansTarihSemasi = z.string().regex(ISO_TARIH, 'YYYY-MM-DD biçiminde olmalı').refine(
  gecerliTakvimTarihiMi,
  'Geçersiz takvim tarihi',
);

/** Showcase API'den gelen tarih-only veya ISO datetime tarihini kabul eder. */
const ShowcaseTarihGirdiSemasi = z
  .string()
  .min(10)
  .refine((s) => gecerliTakvimTarihiMi(s.slice(0, 10)), 'Geçersiz tarih');

const Kimlik = z.string().min(1).max(200);
const KisaMetin = z.string().min(1).max(300);

// --- Kalıcı finans özeti ve hesaplama girdisi ---

export const ShowcaseTaksitSemasi = z.strictObject({
  id: Kimlik,
  source_type: z.literal('payment').optional(),
  customer_id: Kimlik,
  customer_name: KisaMetin,
  label: KisaMetin,
  due_date: ShowcaseTarihGirdiSemasi,
  days_remaining: z.int().optional(),
  status: OdemeDurumuSemasi,
  amount: z.number().finite().nullable(),
  currency: FinansParaBirimi,
  service_id: Kimlik.nullable().optional(),
});
export type ShowcaseTaksit = z.infer<typeof ShowcaseTaksitSemasi>;

export const ShowcaseHizmetSemasi = z.strictObject({
  id: Kimlik,
  source_type: z.literal('customer_service').optional(),
  customer_id: Kimlik,
  customer_name: KisaMetin,
  type: HizmetTuruSemasi,
  label: z.string().max(300).nullable().optional(),
  provider: z.string().max(200).nullable().optional(),
  period_end: ShowcaseTarihGirdiSemasi.nullable().optional(),
  days_remaining: z.int().nullable().optional(),
  is_active: z.boolean(),
  amount: z.number().finite().nullable(),
  currency: FinansParaBirimi,
  domain: z.string().max(255).nullable().optional(),
  domain_owner: z.string().max(100).nullable().optional(),
  domain_expiry_date: ShowcaseTarihGirdiSemasi.nullable().optional(),
  linked_payment_ids: z.array(Kimlik).optional(),
  in_totals: z.boolean().optional(),
});
export type ShowcaseHizmet = z.infer<typeof ShowcaseHizmetSemasi>;

export const ShowcaseDomainSemasi = z.strictObject({
  id: Kimlik.optional(),
  customer_id: Kimlik,
  customer_name: KisaMetin,
  domain: z.string().min(1).max(255).nullable(),
  domain_owner: z.string().max(100).nullable().optional(),
  domain_expiry_date: ShowcaseTarihGirdiSemasi.nullable(),
  hizmet_bitis_tarihi: FinansTarihSemasi.optional(),
  eslestirme_gerekli: z.boolean().optional(),
});
export type ShowcaseDomain = z.infer<typeof ShowcaseDomainSemasi>;

export const ShowcaseFinansOzetiSemasi = z.strictObject({
  as_of: z.string().min(10).max(64),
  business_date: FinansTarihSemasi.optional(),
  payments: z.array(ShowcaseTaksitSemasi),
  services: z.array(ShowcaseHizmetSemasi),
  domains: z.array(ShowcaseDomainSemasi).optional(),
  bilinmeyen_hizmet: z.strictObject({ kaynakId: Kimlik, musteriId: Kimlik }).optional(),
});
export type ShowcaseFinansOzeti = z.infer<typeof ShowcaseFinansOzetiSemasi>;

// --- Host Finans Görünümü ---

export const ParaBirimiOzetSemasi = z.strictObject({
  toplamKurus: z.int(),
  adet: z.int().nonnegative(),
});
export type ParaBirimiOzet = z.infer<typeof ParaBirimiOzetSemasi>;

export const ParaBirimiToplamlariSemasi = z.strictObject({
  TRY: ParaBirimiOzetSemasi,
  USD: ParaBirimiOzetSemasi,
  EUR: ParaBirimiOzetSemasi,
  eksikTutarAdedi: z.int().nonnegative(),
  /** Tutarı olan ama TRY/USD/EUR dışındaki kalemler (müşteri yansıması); eski yanıtlar göndermez. */
  digerParaAdedi: z.int().nonnegative().optional(),
});
export type ParaBirimiToplamlari = z.infer<typeof ParaBirimiToplamlariSemasi>;

export const FinansHataKoduSemasi = z.enum([
  'erisim_yok',
  'hiz_siniri',
  'zaman_asimi',
  'yetkisiz',
  'kapsam_reddedildi',
  'servis_kullanilamiyor',
  'ag_hatasi',
  'gecersiz_yanit',
  'http_hatasi',
]);
export type FinansHataKodu = z.infer<typeof FinansHataKoduSemasi>;
export const FINANS_ISTEK_ID_SINIRI = 200;

export const FinansHataKaydiSemasi = z.strictObject({
  zamanMs: z.int().nonnegative(),
  kod: FinansHataKoduSemasi,
  httpDurum: z.int().positive().optional(),
  retryAfterSn: z.int().positive().optional(),
  istekId: z.string().min(1).max(FINANS_ISTEK_ID_SINIRI).optional(),
  mesaj: z.string().min(1).max(500),
});
export type FinansHataKaydi = z.infer<typeof FinansHataKaydiSemasi>;

export const DomainUyusmazlikSemasi = z.strictObject({
  hizmetBitisTarihi: FinansTarihSemasi.nullable(),
  domainBitisTarihi: FinansTarihSemasi,
  uyari: z.string().min(1).max(400),
});
export type DomainUyusmazlik = z.infer<typeof DomainUyusmazlikSemasi>;

export const FinansTaksitSatiriSemasi = z.strictObject({
  id: Kimlik,
  kaynak: z.literal('payment'),
  kurum: z.literal(MUSTERI_FINANSI_KURUMU),
  musteriId: Kimlik,
  musteriAd: KisaMetin,
  etiket: KisaMetin,
  vadeTarihi: FinansTarihSemasi,
  kalanGun: z.int(),
  dilim: VadeDilimiSemasi,
  saklananDurum: z.enum(['bekliyor', 'gecikti']),
  etkinDurum: z.enum(['bekliyor', 'gecikti']),
  tutarKurus: z.int().nullable(),
  paraBirimi: FinansParaBirimi,
  hizmetId: Kimlik.nullable(),
});
export type FinansTaksitSatiri = z.infer<typeof FinansTaksitSatiriSemasi>;

export const FinansHizmetSatiriSemasi = z.strictObject({
  id: Kimlik,
  kaynak: z.enum(['customer_service', 'project_domain']),
  kurum: z.literal(MUSTERI_FINANSI_KURUMU),
  musteriId: Kimlik,
  musteriAd: KisaMetin,
  hizmetTuru: HizmetTuruSemasi,
  etiket: KisaMetin,
  saglayici: z.string().max(200).nullable(),
  vadeTarihi: FinansTarihSemasi.nullable(),
  kalanGun: z.int().nullable(),
  dilim: VadeDilimiSemasi,
  tarihEksik: z.boolean(),
  vadeDurumEtiketi: z.string().min(1).max(100).nullable(),
  tutarKurus: z.int().nullable(),
  paraBirimi: FinansParaBirimi,
  alanAdi: z.string().max(255).nullable(),
  domainSahibi: z.string().max(100).nullable(),
  domainBitisTarihi: FinansTarihSemasi.nullable(),
  domainUyusmazligi: DomainUyusmazlikSemasi.nullable(),
  eslestirmeGerekli: z.boolean(),
  bagliTaksitIdleri: z.array(Kimlik),
  toplamaDahil: z.boolean().optional(),
});
export type FinansHizmetSatiri = z.infer<typeof FinansHizmetSatiriSemasi>;

export const FinansUyariSemasi = z.strictObject({
  kod: z.enum(['domain_tarih_uyusmazligi', 'tarih_eksik', 'eslestirme_gerekli', 'domain_sahibi_biz', 'bilinmeyen_hizmet_turu']),
  kaynakId: Kimlik,
  musteriId: Kimlik,
  mesaj: z.string().min(1).max(400),
  hizmetBitisTarihi: FinansTarihSemasi.nullable().optional(),
  domainBitisTarihi: FinansTarihSemasi.nullable().optional(),
});
export type FinansUyari = z.infer<typeof FinansUyariSemasi>;

export const FinansDilimOzetiSemasi = z.strictObject({
  dilim: VadeDilimiSemasi,
  taksitAdedi: z.int().nonnegative(),
  hizmetAdedi: z.int().nonnegative(),
  tahsilat: ParaBirimiToplamlariSemasi,
  yenileme: ParaBirimiToplamlariSemasi,
});
export type FinansDilimOzeti = z.infer<typeof FinansDilimOzetiSemasi>;

export const FinansGorunumuSemasi = z.strictObject({
  kurum: z.literal(MUSTERI_FINANSI_KURUMU),
  durum: FinansDurumSemasi,
  elleYenileGerekli: z.boolean(),
  eskiVeriEtiketi: z.string().min(1).max(200).nullable(),
  isGunu: FinansTarihSemasi,
  sonBasariliYenilemeMs: z.int().nonnegative().nullable(),
  sunucuZamani: z.string().nullable(),
  taksitler: z.array(FinansTaksitSatiriSemasi),
  hizmetler: z.array(FinansHizmetSatiriSemasi),
  dilimler: z.strictObject({
    gecikmis: FinansDilimOzetiSemasi,
    bugun: FinansDilimOzetiSemasi,
    gun_1_7: FinansDilimOzetiSemasi,
    gun_8_30: FinansDilimOzetiSemasi,
    ileri: FinansDilimOzetiSemasi,
    tarih_eksik: FinansDilimOzetiSemasi,
  }),
  tahsilatToplami: ParaBirimiToplamlariSemasi,
  yenilemeToplami: ParaBirimiToplamlariSemasi,
  uyarilar: z.array(FinansUyariSemasi),
  hatalar: z.array(FinansHataKaydiSemasi),
});
export type FinansGorunumu = z.infer<typeof FinansGorunumuSemasi>;

// --- Tek Vade Takvimi (v4 §27.2) ---

export const VadeTutarSemasi = z.strictObject({
  kurus: z.int(),
  paraBirimi: FinansParaBirimi,
});
export type VadeTutar = z.infer<typeof VadeTutarSemasi>;

export const VadeKalemiSemasi = z.strictObject({
  kaynak: VadeKaynagiSemasi,
  kaynakId: Kimlik,
  kurum: Kimlik,
  tur: z.string().min(1).max(60),
  yon: VadeYonuSemasi,
  vade: FinansTarihSemasi.nullable(),
  kalanGun: z.int().nullable(),
  dilim: VadeDilimiSemasi,
  tutar: VadeTutarSemasi.optional(),
  grup: z.string().min(1).max(200).optional(),
  /** Grubu kuran bağın durumu: kalemin en zayıf bağı; aynı FQDN ya da `oneri` bağ `oneri` olur. */
  bagDurumu: z.enum(['oneri', 'onayli']).optional(),
  etiket: z.string().min(1).max(300).optional(),
  musteriId: Kimlik.optional(),
  alanAdi: z.string().min(1).max(255).optional(),
  ekTarih: FinansTarihSemasi.optional(),
  uyari: z.string().min(1).max(400).optional(),
  odemeYonu: OdemeYonuSemasi.optional(),
  sinif: GizlilikSinifiSemasi,
});
export type VadeKalemi = z.infer<typeof VadeKalemiSemasi>;

export const VadeIpucuSemasi = z.strictObject({
  kod: z.enum(['domain_sahibi_biz', 'iliskili_fatura_onerisi']),
  kaynakId: Kimlik,
  alanAdi: z.string().max(255).nullable(),
  mesaj: z.string().min(1).max(400),
});
export type VadeIpucu = z.infer<typeof VadeIpucuSemasi>;

// --- RPC params ve sonuç şemaları (`finans.yenile`, `vade.liste`) ---

/** elle:false, ağ çağrısı yapmadan yerel anlığı okur. */
export const FinansYenileParamsSemasi = z
  .strictObject({ elle: z.boolean().optional() })
  .nullable()
  .optional();
export type FinansYenileParams = z.infer<typeof FinansYenileParamsSemasi>;

export const FinansYenileSonucuSemasi = FinansGorunumuSemasi;
export type FinansYenileSonucu = z.infer<typeof FinansYenileSonucuSemasi>;

export const VadeListeParamsSemasi = z
  .strictObject({
    kurum: Kimlik.optional(),
    dilim: VadeDilimiSemasi.optional(),
  })
  .nullable()
  .optional();
export type VadeListeParams = z.infer<typeof VadeListeParamsSemasi>;

export const VadeListeSonucuSemasi = z.strictObject({
  isGunu: FinansTarihSemasi,
  durum: FinansDurumSemasi,
  eskiVeriEtiketi: z.string().min(1).max(200).nullable(),
  kalemler: z.array(VadeKalemiSemasi),
  toplamlar: z.strictObject({
    tahsil: ParaBirimiToplamlariSemasi,
    yenile: ParaBirimiToplamlariSemasi,
    ode: ParaBirimiToplamlariSemasi,
  }),
  ipuclari: z.array(VadeIpucuSemasi),
});
export type VadeListeSonucu = z.infer<typeof VadeListeSonucuSemasi>;

// --- Kayıt modu (plan §8.5) ---

/** Host'un finans kayıt görünümündeki sabit metinler; yapı bilen sunum bunlarla denetler. */
export const FINANS_KAYIT_METINLERI = {
  tarihEksik: 'Tarih eksik',
  domainUyusmazligi: 'Domain tarihleri farklı',
  musteri: (sira: number): string => `Müşteri ${sira}`,
  taksit: (sira: number): string => `Taksit #${sira}`,
  hizmet: (tur: HizmetTuru): string => hizmetTuruEtiketi(tur),
} as const;

const KAYIT_MUSTERI_ADI = /^Müşteri \d+$/;

function bosToplamMi(t: z.infer<typeof ParaBirimiToplamlariSemasi>): boolean {
  return t.eksikTutarAdedi === 0 && [t.TRY, t.USD, t.EUR].every(p => p.toplamKurus === 0 && p.adet === 0);
}

/**
 * `finans.yenile` kayıt modu sunumu. Genel sunum() takma adı büyük/küçük harf duyarsız uyguladığı için
 * `kurum: 'meanval'` sabitini bozuyordu; bu sunum şema sabitlerine ve enum'lara dokunmaz. Gövde zaten
 * host'un kayıt görünümüdür (ad, tutar, serbest metin yok); değilse fırlatır ve çıkış fail-closed olur.
 */
export function finansSunumu(sonuc: unknown): FinansGorunumu {
  const g = FinansGorunumuSemasi.parse(sonuc);
  const m = FINANS_KAYIT_METINLERI;
  const taksitlerGizli = g.taksitler.every((t, i) =>
    t.tutarKurus === null && KAYIT_MUSTERI_ADI.test(t.musteriAd) && t.etiket === m.taksit(i + 1));
  const hizmetlerGizli = g.hizmetler.every(h =>
    h.tutarKurus === null && KAYIT_MUSTERI_ADI.test(h.musteriAd) && h.etiket === m.hizmet(h.hizmetTuru)
    && h.saglayici === null && h.alanAdi === null && h.domainSahibi === null
    && (h.vadeDurumEtiketi === null || h.vadeDurumEtiketi === m.tarihEksik)
    && (h.domainUyusmazligi === null || h.domainUyusmazligi.uyari === m.domainUyusmazligi));
  const toplamlarBos = [g.tahsilatToplami, g.yenilemeToplami, ...Object.values(g.dilimler).flatMap(d => [d.tahsilat, d.yenileme])]
    .every(bosToplamMi);
  const metinlerSabit = g.uyarilar.every(u => u.mesaj === u.kod) && g.hatalar.every(h => h.mesaj === h.kod);
  if (!taksitlerGizli || !hizmetlerGizli || !toplamlarBos || !metinlerSabit) {
    throw new Error('Kayıt modunda kurulmamış finans gövdesi');
  }
  return g;
}

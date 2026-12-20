// Eksikler: müşteri yansımasından canlı türetilen eksik alanlar (ağsız) ve müşteri başına tek düzeltme kartı
// (`kayit_duzeltme`). Kart onaylanınca tek atomik Showcase changeset olarak yazılır; alanlar changeset
// gövdesine bire bir eşlenir. Ödeme silme ve teklif düzeltme kartları `musteriIslem.ts`'te. Bu dosya oneri.ts'i ve rpc.ts'i içe aktarmaz (onlar buradan alır; döngü olmasın).
import { z } from 'zod';
import { OdemeTuruSemasi } from './bakim.js';
import { FinansTarihSemasi, HizmetTuruSemasi, OdemeDurumuSemasi, ParaBirimiSemasi, VadeTutarSemasi } from './finans.js';
import {
  HesapSahibiSemasi, MusteriIliskisiSemasi, MusteriKimligiSemasi as Kimlik, MusteriYansimaDurumuSemasi, OdeyenSemasi,
  TeklifDurumuSemasi, YansitmaKipiSemasi,
} from './musteri.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const MUSTERI_EKSIK_METOTLARI = ['musteri.eksikler', 'musteri.eksikKartAc'] as const;
export type MusteriEksikMetodu = (typeof MUSTERI_EKSIK_METOTLARI)[number];

export const EKSIK_MUSTERI_AZAMI = 500;
export const EKSIK_HIZMET_AZAMI = 200;
export const EKSIK_TEKLIF_AZAMI = 100;
/** Hizmet başına listelenen açık alacak sınırı. */
export const EKSIK_ODEME_AZAMI = 100;
/** Showcase changeset en çok 50 hizmet satırı kabul eder (güncelleme + yeni toplamı). */
export const EKSIK_KART_SATIR_AZAMI = 50;
const DEFTER_TUTAR_UST_KURUS = 10_000_000_000_000;

/** Eksik alan kodları; `odeme_tutar` Ofis'ten yazılamaz. `pasif_acik_odeme` ödeme silme, `teklif_*` teklif düzeltme
 *  kartıyla (`musteri.eksikIslemAc`) giderilir. */
export const EksikAlanSemasi = z.enum([
  'iliski', 'saglayici', 'tutar', 'donem_baslangic', 'hesap_sahibi', 'odeyen', 'yansitma', 'teklif_toplam',
  'teklif_gecerlilik', 'odeme_tutar', 'pasif_acik_odeme', 'tanimlayici',
]);
export type EksikAlan = z.infer<typeof EksikAlanSemasi>;

/** Showcase müşteri durumu (changeset `customer.existing.set.status`). */
export const MusteriDurumuSemasi = z.enum(['teklif', 'aktif', 'pasif', 'tamamlandi']);
export type MusteriDurumu = z.infer<typeof MusteriDurumuSemasi>;

/** Eksiklerde yeni açılabilen hizmet türleri. */
export const YeniHizmetTuruSemasi = z.enum(['alan_adi', 'sunucu', 'mail']);
export type YeniHizmetTuru = z.infer<typeof YeniHizmetTuruSemasi>;

// --- Sahiplik kuralları (Showcase `lib/office/sahiplik.ts` `sahiplikDogrula` ile bire bir) ---

export const SAHIPLIK_SORUN_KODLARI = [
  'invalid_enum_value', 'musteri_oder_yansitilmaz', 'yansitilmayan_tutar', 'odeyen_dogrulanmali', 'bakim_yansitmasi_gecersiz',
] as const;
export type SahiplikSorunKodu = (typeof SAHIPLIK_SORUN_KODLARI)[number];
export type SahiplikAlani = 'hesapSahibi' | 'odeyen' | 'yansitma' | 'tutar';
export interface SahiplikSorunu { alan: SahiplikAlani; kod: SahiplikSorunKodu }

export const SAHIPLIK_SORUN_METINLERI: Readonly<Record<SahiplikSorunKodu, string>> = {
  invalid_enum_value: 'Geçersiz değer',
  musteri_oder_yansitilmaz: 'Müşteri ödüyorsa yansıtma "yok" olmalı',
  yansitilmayan_tutar: 'Yansıtılmayan kalemde tutar olamaz',
  odeyen_dogrulanmali: 'Ödeyen bilinmiyorsa yansıtma "doğrulanacak" olmalı',
  bakim_yansitmasi_gecersiz: 'Bakım ayrı ya da doğrulanacak yansıtılır ve müşteri ödeyemez',
};

/** Açık alacak açılabilen ve toplama giren yansıtma kipleri (Showcase `toplamaGirer`). */
export const yansitmaOdemeAcar = (yansitma: string): boolean => yansitma === 'ayri' || yansitma === 'dogrulanacak';

const HESAP_SAHIPLERI: readonly string[] = HesapSahibiSemasi.options;
const ODEYENLER: readonly string[] = OdeyenSemasi.options;
const YANSITMA_KIPLERI: readonly string[] = YansitmaKipiSemasi.options;

/** Birleşik hizmet satırını (yansıma + değişiklik) denetler; boş dizi: Showcase kabul eder. */
export function sahiplikSorunlari(s: {
  tur: string; hesapSahibi: string; odeyen: string; yansitma: string; tutar?: number | null | undefined;
}): SahiplikSorunu[] {
  const sorunlar: SahiplikSorunu[] = [];
  for (const [alan, degerler] of [
    ['hesapSahibi', HESAP_SAHIPLERI], ['odeyen', ODEYENLER], ['yansitma', YANSITMA_KIPLERI],
  ] as const) {
    if (!degerler.includes(s[alan])) sorunlar.push({ alan, kod: 'invalid_enum_value' });
  }
  if (s.odeyen === 'musteri' && s.yansitma !== 'yok') sorunlar.push({ alan: 'yansitma', kod: 'musteri_oder_yansitilmaz' });
  if ((s.yansitma === 'yok' || s.yansitma === 'bakima_dahil') && s.tutar != null) {
    sorunlar.push({ alan: 'tutar', kod: 'yansitilmayan_tutar' });
  }
  if (s.odeyen === 'bilinmiyor' && s.yansitma !== 'dogrulanacak') sorunlar.push({ alan: 'yansitma', kod: 'odeyen_dogrulanmali' });
  if (s.tur === 'bakim' && (!yansitmaOdemeAcar(s.yansitma) || s.odeyen === 'musteri')) {
    sorunlar.push({ alan: 'yansitma', kod: 'bakim_yansitmasi_gecersiz' });
  }
  return sorunlar;
}

// --- musteri.eksikler ---

const Adet = z.int().nonnegative();
const Eksikler = z.array(EksikAlanSemasi).max(EksikAlanSemasi.options.length);

/** Hizmete bağlı açık (bekliyor/gecikti) alacak; silme kartının kaynağı. */
export const EksikOdemeSemasi = z.strictObject({
  odemeId: Kimlik,
  aciklama: z.string().max(500),
  vade: FinansTarihSemasi,
  durum: OdemeDurumuSemasi.extract(['bekliyor', 'gecikti']),
  tutar: VadeTutarSemasi.nullable(),
  tur: OdemeTuruSemasi,
  /** Bağlı iptal olmayan fatura var; silinemez. */
  faturali: z.boolean(),
  /** Silme kartı açılabilir (revizyon var, faturasız, teklif taksidi değil, müşteri arşivli değil). */
  yazilabilir: z.boolean(),
});

export const EksikHizmetSemasi = z.strictObject({
  hizmetId: Kimlik,
  tur: HizmetTuruSemasi,
  etiket: z.string().max(300).nullable(),
  tanimlayici: z.string().max(253).nullable(),
  saglayici: z.string().max(200).nullable(),
  donemBaslangic: FinansTarihSemasi.nullable(),
  donemBitis: FinansTarihSemasi,
  tutar: VadeTutarSemasi.nullable(),
  /** Hizmetin kendi para birimi (tutar boşken de); tutar girdisinin varsayılanı. */
  paraBirimi: ParaBirimiSemasi,
  hesapSahibi: HesapSahibiSemasi,
  odeyen: OdeyenSemasi,
  yansitma: YansitmaKipiSemasi,
  aktif: z.boolean(),
  eksikler: Eksikler,
  /** Açık (bekliyor/gecikti) alacak sayısı. */
  acikOdemeAdedi: Adet,
  /** Tutarı boş açık alacak sayısı (`odeme_tutar`). */
  tutarsizOdemeAdedi: Adet,
  acikOdemeler: z.array(EksikOdemeSemasi).max(EKSIK_ODEME_AZAMI),
  /** Satırın revizyonu var ve müşteri arşivli değil. */
  yazilabilir: z.boolean(),
});

export const EksikTeklifSemasi = z.strictObject({
  teklifId: Kimlik,
  baslik: z.string().max(300),
  durum: TeklifDurumuSemasi,
  toplam: VadeTutarSemasi.nullable(),
  /** Teklifin para birimi (toplam boşken de); düzeltme girdisinin varsayılanı. */
  paraBirimi: ParaBirimiSemasi,
  gecerlilik: FinansTarihSemasi.nullable(),
  eksikler: Eksikler,
  /** Düzeltme kartı açılabilir (revizyon var, müşteri arşivli değil). */
  yazilabilir: z.boolean(),
});

export const EksikMusteriSemasi = z.strictObject({
  musteriId: Kimlik,
  ad: z.string().max(300),
  iliski: MusteriIliskisiSemasi.nullable(),
  /** Showcase durumu; tanınmayan değerde null. */
  durum: MusteriDurumuSemasi.nullable(),
  /** Müşteri satırının revizyonu var (changeset `expected_revision`). */
  yazilabilir: z.boolean(),
  eksikler: Eksikler,
  /** Bu müşteri için bekleyen `kayit_duzeltme` kartı; yoksa null. */
  acikKartId: z.int().positive().nullable(),
  hizmetler: z.array(EksikHizmetSemasi).max(EKSIK_HIZMET_AZAMI),
  teklifler: z.array(EksikTeklifSemasi).max(EKSIK_TEKLIF_AZAMI),
});

export const EksikSayilariSemasi = z.strictObject({
  /** En az bir eksiği olan müşteri. */
  musteri: Adet,
  /** Tüm eksik alan girdileri. */
  toplam: Adet,
  /** Ofis'ten düzeltilebilenler (rozet). */
  yazilabilir: Adet,
  /** Ofis'ten giderilemeyenler (salt-okunur). */
  saltOkunur: Adet,
});

export const MusteriEksiklerParamsSemasi = z.strictObject({});
export const MusteriEksiklerSonucuSemasi = z.strictObject({
  /** Kayıt modu: true, listeler boş. */
  gizli: z.boolean(),
  durum: MusteriYansimaDurumuSemasi,
  kesitAt: GozlemZamaniSemasi.nullable(),
  musteriler: z.array(EksikMusteriSemasi).max(EKSIK_MUSTERI_AZAMI),
  sayilar: EksikSayilariSemasi,
  kirpildi: z.boolean().optional(),
}).refine((s) => !s.gizli || s.musteriler.length === 0, { message: 'Gizli sonuçta liste boş olmalı', path: ['musteriler'] });

// --- musteri.eksikKartAc ---

// Showcase `ledger-yazma-schema.ts` ile aynı desenler (sayısal TLD yok; slug'da ardışık tire yok).
const FQDN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const Kurus = z.int().min(0).max(DEFTER_TUTAR_UST_KURUS);
const Saglayici = z.string().trim().min(1).max(200);

export const EksikKartMusteriSemasi = z.discriminatedUnion('mod', [
  z.strictObject({
    mod: z.literal('mevcut'), musteriId: Kimlik, iliski: MusteriIliskisiSemasi.optional(), durum: MusteriDurumuSemasi.optional(),
  }),
  z.strictObject({
    mod: z.literal('yeni'),
    ad: z.string().trim().min(1).max(300),
    sirket: z.string().trim().min(1).max(300).nullable(),
    slug: z.string().max(100).regex(SLUG),
    iliski: MusteriIliskisiSemasi,
  }),
]);

/** Changeset `update.set` karşılığı: saglayici→provider, tutarKurus→amount_minor, paraBirimi→currency,
 *  donemBaslangic→period_start, hesapSahibi→account_owner, odeyen→payer, yansitma→charge_mode, aktif→is_active. */
export const EksikHizmetDegisikligiSemasi = z.strictObject({
  /** Changeset `identifier`; alan adında küçük harf FQDN (Showcase birleşik satırda zorunlu tutar). */
  tanimlayici: z.string().max(253).regex(FQDN, 'Küçük harf geçerli alan adı olmalı').optional(),
  saglayici: Saglayici.nullable().optional(),
  tutarKurus: Kurus.nullable().optional(),
  paraBirimi: ParaBirimiSemasi.optional(),
  donemBaslangic: FinansTarihSemasi.nullable().optional(),
  hesapSahibi: HesapSahibiSemasi.optional(),
  odeyen: OdeyenSemasi.optional(),
  yansitma: YansitmaKipiSemasi.optional(),
  aktif: z.boolean().optional(),
}).refine((s) => Object.values(s).some((d) => d !== undefined), { message: 'En az bir alan' });

export const EksikHizmetGuncellemesiSemasi = z.strictObject({ hizmetId: Kimlik, set: EksikHizmetDegisikligiSemasi });

/** Changeset `create.service` karşılığı; is_active=true, bitiş kaynağı ve not host'ta null doldurulur. */
export const YeniHizmetSemasi = z.strictObject({
  tur: YeniHizmetTuruSemasi,
  etiket: z.string().trim().min(1).max(300).nullable(),
  tanimlayici: z.string().min(1).max(253).refine((s) => s === s.toLowerCase(), 'Küçük harf olmalı').nullable(),
  saglayici: Saglayici.nullable(),
  donemBaslangic: FinansTarihSemasi.nullable(),
  donemBitis: FinansTarihSemasi,
  donemYil: z.int().min(1).max(100),
  tutarKurus: Kurus.nullable(),
  paraBirimi: ParaBirimiSemasi,
  hesapSahibi: HesapSahibiSemasi,
  odeyen: OdeyenSemasi,
  yansitma: YansitmaKipiSemasi,
}).superRefine((h, ctx) => {
  if (h.tur === 'alan_adi' && (h.tanimlayici === null || !FQDN.test(h.tanimlayici))) {
    ctx.addIssue({ code: 'custom', message: 'Alan adı hizmetinde geçerli FQDN zorunlu', path: ['tanimlayici'] });
  }
  for (const s of sahiplikSorunlari({ ...h, tutar: h.tutarKurus })) {
    ctx.addIssue({ code: 'custom', message: s.kod, path: [s.alan === 'tutar' ? 'tutarKurus' : s.alan] });
  }
});

const KartAlanlari = {
  musteri: EksikKartMusteriSemasi,
  guncellemeler: z.array(EksikHizmetGuncellemesiSemasi).max(EKSIK_KART_SATIR_AZAMI),
  yeniHizmetler: z.array(YeniHizmetSemasi).max(EKSIK_KART_SATIR_AZAMI),
};

type KartIcerigi = {
  musteri: z.infer<typeof EksikKartMusteriSemasi>;
  guncellemeler: z.infer<typeof EksikHizmetGuncellemesiSemasi>[];
  yeniHizmetler: z.infer<typeof YeniHizmetSemasi>[];
};

/** Kart bütünü: en az bir değişiklik, satır sınırı, yinelenen hizmet ve tekil alan adı. */
function kartIcerigiDenetle(k: KartIcerigi, ctx: z.RefinementCtx): void {
  if (k.guncellemeler.length + k.yeniHizmetler.length > EKSIK_KART_SATIR_AZAMI) {
    ctx.addIssue({ code: 'custom', message: 'En çok 50 hizmet satırı', path: ['yeniHizmetler'] });
  }
  if (k.musteri.mod === 'yeni') {
    if (k.guncellemeler.length > 0) ctx.addIssue({ code: 'custom', message: 'Yeni müşteride güncelleme olmaz', path: ['guncellemeler'] });
    if (k.yeniHizmetler.length === 0) ctx.addIssue({ code: 'custom', message: 'En az bir yeni hizmet', path: ['yeniHizmetler'] });
  } else if (k.musteri.iliski === undefined && k.musteri.durum === undefined && k.guncellemeler.length === 0 && k.yeniHizmetler.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'Boş değişiklik', path: ['guncellemeler'] });
  }
  const kimlikler = k.guncellemeler.map((g) => g.hizmetId.toLowerCase());
  if (new Set(kimlikler).size !== kimlikler.length) {
    ctx.addIssue({ code: 'custom', message: 'Yinelenen hizmet', path: ['guncellemeler'] });
  }
  // Showcase: aktif alan_adi + ayri/dogrulanacak satırlarda identifier tekil.
  const adlar = k.yeniHizmetler.flatMap((h) =>
    h.tur === 'alan_adi' && h.tanimlayici !== null && yansitmaOdemeAcar(h.yansitma) ? [h.tanimlayici] : []);
  if (new Set(adlar).size !== adlar.length) {
    ctx.addIssue({ code: 'custom', message: 'Yinelenen alan adı', path: ['yeniHizmetler'] });
  }
}

export const MusteriEksikKartAcParamsSemasi = z.strictObject(KartAlanlari).superRefine(kartIcerigiDenetle);
export const MusteriEksikKartAcSonucuSemasi = z.strictObject({ oneriId: z.int().positive() });

/** Onay kutusu kart verisi (`OneriVerisiSemasi` üyesi). */
export const KayitDuzeltmeVerisiSemasi = z.strictObject({
  tur: z.literal('kayit_duzeltme'),
  eylem: z.literal('showcase_kayit_duzeltme'),
  ...KartAlanlari,
}).superRefine(kartIcerigiDenetle);

export const MUSTERI_EKSIK_SEMALARI = {
  'musteri.eksikler': { params: MusteriEksiklerParamsSemasi, sonuc: MusteriEksiklerSonucuSemasi },
  'musteri.eksikKartAc': { params: MusteriEksikKartAcParamsSemasi, sonuc: MusteriEksikKartAcSonucuSemasi },
} as const satisfies Record<MusteriEksikMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type EksikOdeme = z.infer<typeof EksikOdemeSemasi>;
export type EksikHizmet = z.infer<typeof EksikHizmetSemasi>;
export type EksikTeklif = z.infer<typeof EksikTeklifSemasi>;
export type EksikMusteri = z.infer<typeof EksikMusteriSemasi>;
export type EksikSayilari = z.infer<typeof EksikSayilariSemasi>;
export type MusteriEksiklerSonucu = z.infer<typeof MusteriEksiklerSonucuSemasi>;
export type EksikKartMusteri = z.infer<typeof EksikKartMusteriSemasi>;
export type EksikHizmetDegisikligi = z.infer<typeof EksikHizmetDegisikligiSemasi>;
export type EksikHizmetGuncellemesi = z.infer<typeof EksikHizmetGuncellemesiSemasi>;
export type YeniHizmet = z.infer<typeof YeniHizmetSemasi>;
export type MusteriEksikKartAcParams = z.infer<typeof MusteriEksikKartAcParamsSemasi>;
export type MusteriEksikKartAcSonucu = z.infer<typeof MusteriEksikKartAcSonucuSemasi>;
export type KayitDuzeltmeVerisi = z.infer<typeof KayitDuzeltmeVerisiSemasi>;

// Onay kutusu: keşif farkı, sahiplik ve bağ önerisi kartları (göç 018 `musteri_oneri`). Showcase'e giden
// kart yalnız `approval` onayıyla yazar; yerel bağ ve bilgi kartı onaysızdır. Model çağrısı yok.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import {
  BakimEylemiSemasi, BakimOneriTuruSemasi, FiyatVerisiSemasi, OneriGirdisiSemasi, TahsilatVerisiSemasi,
  YenilemeTaslagiVerisiSemasi, YillikUcretIhlaliVerisiSemasi,
} from './bakim.js';
import {
  FaturaEylemiSemasi, FaturaKesimVerisiSemasi, FaturaOneriTuruSemasi, FaturaTaslagiVerisiSemasi, FaturaTopluMuafVerisiSemasi,
} from './fatura.js';
import { FinansTarihSemasi } from './finans.js';
import {
  EkIsFiyatVerisiSemasi, FiyatEylemiSemasi, FiyatOneriTuruSemasi, KatalogGuncellemeVerisiSemasi, TeklifTaksidiVerisiSemasi,
} from './fiyat.js';
import { AlanAdiSemasi } from './kesif.js';
import { MusteriKimligiSemasi } from './musteri.js';
import { MusteriBagiTuruSemasi } from './musteriBagi.js';
import { KayitDuzeltmeVerisiSemasi } from './musteriEksik.js';
import {
  OdemeOdendiVerisiSemasi, OdemeSilmeVerisiSemasi, ProjeTaksidiVerisiSemasi, TeklifDuzeltmeVerisiSemasi,
} from './musteriIslem.js';
import { GozlemZamaniSemasi } from './ortamlar.js';
import { SiteFiyatVerisiSemasi } from './siteFiyat.js';

export const ONERI_METOTLARI = ['oneri.liste', 'oneri.onizle', 'oneri.uygula', 'oneri.reddet', 'oneri.makbuzAl'] as const;
export type OneriMetodu = (typeof ONERI_METOTLARI)[number];

export const ONERI_HATA_KODLARI = [
  'oneri_yok', 'oneri_kapali', 'onizleme_bayat', 'onay_gecersiz', 'makbuz_bekliyor', 'crm_erisim_yok', 'kayit_modu',
  'bag_var', 'bag_yok', 'gecersiz_bag', 'reddedilemez', 'girdi_gecersiz', 'yansima_eski', 'fatura_uygun_degil',
  'kalibrasyon_gerekli', 'bakim_kapsaminda', 'crm_hiz_siniri',
] as const;
export type OneriHataKodu = (typeof ONERI_HATA_KODLARI)[number];

export const ONERI_LISTE_AZAMI = 500;

export const OneriTuruSemasi = z.enum([
  'kesif_farki', 'sahiplik_onerisi', 'bag_onerisi', ...BakimOneriTuruSemasi.options, ...FaturaOneriTuruSemasi.options,
  ...FiyatOneriTuruSemasi.options, 'kayit_duzeltme', 'odeme_silme', 'teklif_duzeltme', 'proje_taksidi', 'odeme_odendi',
]);
export const KesifFarkiAltTuruSemasi = z.enum([
  'bitis_ileri', 'bitis_farkli', 'kayit_sirketi_degisti', 'ns_degisti', 'a_bizden_cikti', 'alan_dustu',
]);
export const OneriDurumuSemasi = z.enum(['acik', 'onay_bekliyor', 'uygulaniyor', 'uygulandi', 'reddedildi', 'gecersiz', 'hata']);
/** showcase_*: onaylı dış yazım; yerel_bag: onaysız yerel bağ; bilgi: yalnız kanıt (kabul kartı kapatır). */
export const OneriEylemiSemasi = z.enum([
  'showcase_bitis', 'showcase_sahiplik', 'yerel_bag', 'bilgi', ...BakimEylemiSemasi.options, ...FaturaEylemiSemasi.options,
  ...FiyatEylemiSemasi.options, 'showcase_kayit_duzeltme', 'showcase_odeme_silme', 'showcase_teklif_duzeltme',
  'showcase_proje_taksidi', 'showcase_odeme_odendi',
]);
export const SahiplikSinyaliSemasi = z.enum(['kasa_fatura', 'coolify_ip', 'bulut_ip']);
export const BagSinyaliSemasi = z.enum(['alt_ad', 'paylasilan_ip', 'coolify_repo']);
export const OneriKimligiSemasi = z.int().positive();

const KisaDeger = z.string().max(500).nullable();

export const KesifFarkiVerisiSemasi = z.strictObject({
  tur: z.literal('kesif_farki'),
  altTur: KesifFarkiAltTuruSemasi,
  eylem: z.enum(['showcase_bitis', 'bilgi']),
  /** Kayıtlı alan. */
  alan: AlanAdiSemasi,
  /** a_bizden_cikti: değişen ad. */
  fqdn: AlanAdiSemasi.nullable(),
  oncekiGun: FinansTarihSemasi.nullable(),
  yeniGun: FinansTarihSemasi.nullable(),
  /** Showcase kaydındaki bitiş (bitis_farkli). */
  kayitGun: FinansTarihSemasi.nullable(),
  kaynak: z.enum(['rdap', 'whois']).nullable(),
  dogrulamaAt: GozlemZamaniSemasi.nullable(),
  /** Kayıt şirketi, sıralı NS ya da A kümesi (virgüllü). */
  oncekiDeger: KisaDeger,
  yeniDeger: KisaDeger,
});

export const SahiplikVerisiSemasi = z.strictObject({
  tur: z.literal('sahiplik_onerisi'),
  sinyal: SahiplikSinyaliSemasi,
  eylem: z.enum(['showcase_sahiplik', 'bilgi']),
  alan: z.enum(['payer', 'account_owner']),
  /** null: öneri yok, kullanıcıya sorulur (bulut IP grubu). */
  oneri: z.literal('biz').nullable(),
  mevcut: z.enum(['biz', 'musteri', 'bilinmiyor']),
  fqdn: AlanAdiSemasi.nullable(),
});

export const BagVerisiSemasi = z.strictObject({
  tur: z.literal('bag_onerisi'),
  sinyal: BagSinyaliSemasi,
  eylem: z.literal('yerel_bag'),
  bagTuru: MusteriBagiTuruSemasi,
  deger: z.string().min(1).max(1024),
  /** Sinyali veren ad (alt ad, paylaşılan IP'li ad). */
  fqdn: AlanAdiSemasi.nullable(),
});

export const OneriVerisiSemasi = z.discriminatedUnion('tur', [
  KesifFarkiVerisiSemasi, SahiplikVerisiSemasi, BagVerisiSemasi,
  YillikUcretIhlaliVerisiSemasi, YenilemeTaslagiVerisiSemasi, FiyatVerisiSemasi, TahsilatVerisiSemasi,
  FaturaTaslagiVerisiSemasi, FaturaKesimVerisiSemasi, FaturaTopluMuafVerisiSemasi,
  EkIsFiyatVerisiSemasi, KatalogGuncellemeVerisiSemasi, TeklifTaksidiVerisiSemasi, SiteFiyatVerisiSemasi,
  KayitDuzeltmeVerisiSemasi, OdemeSilmeVerisiSemasi, TeklifDuzeltmeVerisiSemasi, ProjeTaksidiVerisiSemasi,
  OdemeOdendiVerisiSemasi,
]);

export const OneriKartiSemasi = z.strictObject({
  id: OneriKimligiSemasi,
  tur: OneriTuruSemasi,
  durum: OneriDurumuSemasi,
  musteriId: MusteriKimligiSemasi.nullable(),
  hizmetId: MusteriKimligiSemasi.nullable(),
  /** Kartın konusu (alan adı, uygulama); yoksa null. */
  varlik: z.string().max(300).nullable(),
  veri: OneriVerisiSemasi,
  kanitOzeti: z.string().max(500),
  /** Sonucu belirsiz dış yazım: aynı anahtarla `oneri.makbuzAl`. */
  bekleyenMakbuz: z.boolean(),
  /** Son dış yazım hatasının kodu. */
  hata: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).nullable(),
  /** Toplu muafiyet kartı sonuçlandı: yazılan ve reddedilen/atlanan alacak sayısı. */
  topluOzet: z.strictObject({ tamam: z.int().nonnegative(), ret: z.int().nonnegative() }).optional(),
  olusturmaAt: GozlemZamaniSemasi,
  guncellemeAt: GozlemZamaniSemasi,
  kararAt: GozlemZamaniSemasi.nullable(),
});

const Adet = z.int().nonnegative();

export const OneriListeParamsSemasi = z.strictObject({
  tur: OneriTuruSemasi.optional(),
  /** acik: karar bekleyenler (varsayılan); kapali: uygulanan, reddedilen, geçersiz, hata. */
  kapsam: z.enum(['acik', 'kapali']).optional(),
  /** Yalnız rozet sayıları: kart listesi dönmez (sekme kapalıyken hassas kart çekilmez). */
  yalnizSayilar: z.boolean().optional(),
});
export const OneriListeSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  kartlar: z.array(OneriKartiSemasi).max(ONERI_LISTE_AZAMI),
  /** Kapanmamış kart sayıları (rozet). */
  acikSayilari: z.strictObject({
    kesif_farki: Adet, sahiplik_onerisi: Adet, bag_onerisi: Adet, yillik_ucret_ihlali: Adet, yenileme_taslagi: Adet, fiyat: Adet,
    tahsilat: Adet, fatura_taslagi: Adet.default(0), fatura_kesim: Adet.default(0),
    ek_is_fiyati: Adet.default(0), katalog_guncelleme: Adet.default(0), teklif_taksidi: Adet.default(0),
    fatura_toplu_muaf: Adet.default(0), site_fiyati: Adet.default(0), kayit_duzeltme: Adet.default(0),
    odeme_silme: Adet.default(0), teklif_duzeltme: Adet.default(0), proje_taksidi: Adet.default(0),
    odeme_odendi: Adet.default(0),
  }),
  kirpildi: z.boolean().optional(),
});

export const OneriKimlikParamsSemasi = z.strictObject({ oneriId: OneriKimligiSemasi });
export const OneriOnizleParamsSemasi = OneriKimlikParamsSemasi.extend({ girdi: OneriGirdisiSemasi.optional() });
export const OneriDegisiklikSemasi = z.strictObject({
  eylem: OneriEylemiSemasi,
  hizmetId: MusteriKimligiSemasi.nullable(),
  alanlar: z.array(z.strictObject({
    alan: z.string().max(40),
    onceki: z.string().max(500).nullable(),
    yeni: z.string().max(500).nullable(),
  })).max(12),
});
export const OneriOnizlemeSemasi = z.strictObject({
  /** Dış yazımlı kartta açılan onay; yerel kartta null. */
  onayId: z.uuid().nullable(),
  hash: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/).nullable(),
  degisiklik: OneriDegisiklikSemasi,
  /** Showcase satırının beklenen revizyonu; yerel kartta null. */
  beklenenRevizyon: z.int().positive().nullable(),
});
export const OneriUygulaParamsSemasi = z.strictObject({
  oneriId: OneriKimligiSemasi,
  onayId: z.uuid().optional(),
  hash: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/).optional(),
});
export const OneriKartSonucuSemasi = z.strictObject({ kart: OneriKartiSemasi });

/** `oneri.guncellendi` olay yükü: yalnız sayılar; alan adı, müşteri adı ve tutar taşımaz. */
export const OneriGuncellendiOlaySemasi = z.strictObject({
  type: z.literal('oneri.guncellendi'),
  ts: z.number(),
  acikAdedi: Adet,
  kesifFarkiAdedi: Adet,
  sahiplikAdedi: Adet,
  bagAdedi: Adet,
  bakimAdedi: Adet.default(0),
  faturaAdedi: Adet.default(0),
  /** Ek iş fiyatı, katalog güncelleme, teklif taksidi ve site fiyatı kartları. */
  fiyatAdedi: Adet.default(0),
});

export const ONERI_SEMALARI = {
  'oneri.liste': { params: OneriListeParamsSemasi, sonuc: OneriListeSonucuSemasi },
  'oneri.onizle': { params: OneriOnizleParamsSemasi, sonuc: OneriOnizlemeSemasi },
  'oneri.uygula': { params: OneriUygulaParamsSemasi, sonuc: OneriKartSonucuSemasi },
  'oneri.reddet': { params: OneriKimlikParamsSemasi, sonuc: OneriKartSonucuSemasi },
  'oneri.makbuzAl': { params: OneriKimlikParamsSemasi, sonuc: OneriKartSonucuSemasi },
} as const satisfies Record<OneriMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type OneriTuru = z.infer<typeof OneriTuruSemasi>;
export type KesifFarkiAltTuru = z.infer<typeof KesifFarkiAltTuruSemasi>;
export type OneriDurumu = z.infer<typeof OneriDurumuSemasi>;
export type OneriEylemi = z.infer<typeof OneriEylemiSemasi>;
export type SahiplikSinyali = z.infer<typeof SahiplikSinyaliSemasi>;
export type BagSinyali = z.infer<typeof BagSinyaliSemasi>;
export type KesifFarkiVerisi = z.infer<typeof KesifFarkiVerisiSemasi>;
export type SahiplikVerisi = z.infer<typeof SahiplikVerisiSemasi>;
export type BagVerisi = z.infer<typeof BagVerisiSemasi>;
export type OneriVerisi = z.infer<typeof OneriVerisiSemasi>;
export type OneriKarti = z.infer<typeof OneriKartiSemasi>;
export type OneriListeParams = z.infer<typeof OneriListeParamsSemasi>;
export type OneriListeSonucu = z.infer<typeof OneriListeSonucuSemasi>;
export type OneriKimlikParams = z.infer<typeof OneriKimlikParamsSemasi>;
export type OneriDegisiklik = z.infer<typeof OneriDegisiklikSemasi>;
export type OneriOnizleme = z.infer<typeof OneriOnizlemeSemasi>;
export type OneriUygulaParams = z.infer<typeof OneriUygulaParamsSemasi>;
export type OneriKartSonucu = z.infer<typeof OneriKartSonucuSemasi>;
export type OneriGuncellendiOlay = z.infer<typeof OneriGuncellendiOlaySemasi>;
export type OneriOnizleParams = z.infer<typeof OneriOnizleParamsSemasi>;

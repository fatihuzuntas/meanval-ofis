// Ek iş fiyatı: sabit sözlükler, kalibrasyon girdisi, sürümlü katalog, motor girdisi/sonucu, kart verileri ve
// `fiyat.*` RPC şemaları. Kodda hiçbir TL değeri yoktur: katalog boş başlar, fiyat yalnız kullanıcının kalibrasyon
// cevaplarından türer. Tutarlar tamsayı kuruş, oranlar baz puan (bp, 10000 = 1). Model çağrısı yok.
// Bu dosya bakim.ts'i, oneri.ts'i ve rpc.ts'i içe aktarmaz (onlar buradan alır; döngü olmasın).
import { z } from 'zod';
import { FINANS_PARA_BIRIMLERI, FinansTarihSemasi as Gun } from './finans.js';
import { MusteriKimligiSemasi as Kimlik } from './musteri.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const FIYAT_METOTLARI = [
  'fiyat.durum', 'fiyat.kalibrasyonAl', 'fiyat.kalibrasyonKaydet', 'fiyat.katalogOner', 'fiyat.katalogOnayla',
  'fiyat.hesapla', 'fiyat.kararlar',
] as const;
export type FiyatMetodu = (typeof FIYAT_METOTLARI)[number];

export const FIYAT_HATA_KODLARI = ['kalibrasyon_eksik', 'katalog_onerisi_yok', 'onizleme_bayat', 'onay_gecersiz', 'kayit_modu'] as const;
export type FiyatHataKodu = (typeof FIYAT_HATA_KODLARI)[number];

export const FIYAT_KALEM_AZAMI = 20;
export const FIYAT_ADET_AZAMI = 20;
export const FIYAT_KARAR_AZAMI = 500;
export const FIYAT_TAKSIT_AZAMI = 36;
/** Senaryo cevabı isteğe bağlı (25 Kas): saatlik, bantlar ve yuvarlama yeter. */
export const FIYAT_ASGARI_CEVAP = 0;
/** Taksit kartı kapalı (Kullanıcı taksit yapmıyor); kod durur, bayrakla açılır. */
export const TAKSIT_KARTI_ACIK: boolean = false;

export const KalemKoduSemasi = z.enum([
  'yeni_sayfa', 'sayfa_revizyonu', 'ozel_bilesen', 'form', 'icerik_girisi', 'entegrasyon', 'yonetim_paneli',
  'veri_aktarimi', 'dil_ekleme', 'seo_calismasi', 'performans', 'hata_duzeltme', 'tasima', 'danismanlik', 'diger',
]);
export type KalemKodu = z.infer<typeof KalemKoduSemasi>;

export const FIYAT_KALEMLERI: Readonly<Record<KalemKodu, { etiket: string; tanim: string }>> = {
  yeni_sayfa: { etiket: 'Yeni sayfa', tanim: 'Sitede olmayan yeni bir sayfanın tasarımı ve kodlanması' },
  sayfa_revizyonu: { etiket: 'Sayfa revizyonu', tanim: 'Mevcut sayfada yerleşim, metin ya da görsel değişikliği' },
  ozel_bilesen: { etiket: 'Özel bileşen', tanim: 'Hesaplayıcı, süzgeçli galeri gibi etkileşimli parça' },
  form: { etiket: 'Form', tanim: 'Alanlı form, doğrulama, bildirim ve kayıt' },
  icerik_girisi: { etiket: 'İçerik girişi', tanim: 'Hazır metin ve görsellerin siteye yerleştirilmesi' },
  entegrasyon: { etiket: 'Entegrasyon', tanim: 'Dış servisle (ödeme, CRM, harita) veri bağlantısı' },
  yonetim_paneli: { etiket: 'Yönetim paneli', tanim: 'Bir varlık için listele, ekle, düzenle ekranı' },
  veri_aktarimi: { etiket: 'Veri aktarımı', tanim: 'Eski sistemden ya da dosyadan veri taşınması' },
  dil_ekleme: { etiket: 'Dil ekleme', tanim: 'Siteye yeni dil desteği ve çeviri altyapısı' },
  seo_calismasi: { etiket: 'SEO çalışması', tanim: 'Teknik SEO, yapısal veri ve meta düzenlemeleri' },
  performans: { etiket: 'Performans', tanim: 'Yükleme hızı ve Core Web Vitals iyileştirmesi' },
  hata_duzeltme: { etiket: 'Hata düzeltme', tanim: 'Bakım kapsamı dışında kalan hata düzeltmesi' },
  tasima: { etiket: 'Taşıma', tanim: 'Sunucu, alan adı ya da altyapı taşıması' },
  danismanlik: { etiket: 'Danışmanlık', tanim: 'Toplantı, inceleme ve teknik danışmanlık' },
  diger: { etiket: 'Diğer', tanim: 'Sözlükte olmayan iş; efor bandı elle seçilir' },
};

export const KarmasiklikSemasi = z.enum(['basit', 'orta', 'yuksek']);
export type Karmasiklik = z.infer<typeof KarmasiklikSemasi>;

/** Efor bantları (dakika, yarı açık [alt, üst)). Saat sınırları sabittir; ücret kalibrasyondan gelir. */
export const EforBandiSemasi = z.enum(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7']);
export type EforBandi = z.infer<typeof EforBandiSemasi>;
export const EFOR_BANTLARI: Readonly<Record<EforBandi, { altDk: number; ustDk: number }>> = {
  b1: { altDk: 30, ustDk: 60 }, b2: { altDk: 60, ustDk: 120 }, b3: { altDk: 120, ustDk: 240 }, b4: { altDk: 240, ustDk: 480 },
  b5: { altDk: 480, ustDk: 960 }, b6: { altDk: 960, ustDk: 2400 }, b7: { altDk: 2400, ustDk: 4800 },
};

export const DuzeltmeEtiketiSemasi = z.enum(['kapsam_genis', 'iliski', 'acil', 'paket_indirimi', 'diger']);
export type DuzeltmeEtiketi = z.infer<typeof DuzeltmeEtiketiSemasi>;

export const SenaryoKoduSemasi = z.enum(['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10']);
export type SenaryoKodu = z.infer<typeof SenaryoKoduSemasi>;

export interface ReferansSenaryo {
  kod: SenaryoKodu; kalem: Exclude<KalemKodu, 'diger'>; adet: number; karmasiklik: Karmasiklik; metin: string;
}
/** Kalibrasyon soruları: fiyat alanı boş gelir, kullanıcı "bu işe ne derdin" diye cevaplar. */
export const REFERANS_SENARYOLAR: readonly ReferansSenaryo[] = [
  { kod: 'R01', kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit', metin: 'Mevcut tasarımla tek içerik sayfası' },
  { kod: 'R02', kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta', metin: 'Özel yerleşimli, birkaç bölümlü sayfa' },
  { kod: 'R03', kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'yuksek', metin: 'Etkileşimli, veriye bağlı sayfa' },
  { kod: 'R04', kalem: 'sayfa_revizyonu', adet: 1, karmasiklik: 'basit', metin: 'Mevcut sayfada metin ve görsel değişikliği' },
  { kod: 'R05', kalem: 'form', adet: 1, karmasiklik: 'orta', metin: 'Çok alanlı form, e-posta bildirimi ve kayıt' },
  { kod: 'R06', kalem: 'entegrasyon', adet: 1, karmasiklik: 'orta', metin: 'Hazır servisle tek yönlü entegrasyon' },
  { kod: 'R07', kalem: 'entegrasyon', adet: 1, karmasiklik: 'yuksek', metin: 'Ödeme ya da çift yönlü veri entegrasyonu' },
  { kod: 'R08', kalem: 'ozel_bilesen', adet: 1, karmasiklik: 'orta', metin: 'Özel bileşen (hesaplayıcı, süzgeçli galeri)' },
  { kod: 'R09', kalem: 'yonetim_paneli', adet: 1, karmasiklik: 'orta', metin: 'Tek varlık için listele, ekle, düzenle ekranı' },
  { kod: 'R10', kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit', metin: 'Bakım kapsamı dışı tek hata düzeltmesi' },
];

const Kurus = z.int().positive().max(Number.MAX_SAFE_INTEGER);
const Para = z.enum(FINANS_PARA_BIRIMLERI);
const Adet = z.int().min(1).max(FIYAT_ADET_AZAMI);
const Sayi = z.int().nonnegative();
const Yil = z.int().min(2015).max(2100);
const Bp = z.int().positive().max(1_000_000);
/** Fiyat kararı bağı: rastgele `fk-<32 hex>` (sıra numarası değil); Showcase `pricing_ref`. */
export const FiyatRefSemasi = z.string().regex(/^fk-[0-9a-f]{32}$/);
export const KatalogOzetiSemasi = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

const BakimKapsamSatiri = z.strictObject({ kalem: KalemKoduSemasi, azamiKarmasiklik: KarmasiklikSemasi, azamiAdet: Adet });
/** Site bedeli bandı (KDV hariç); alt < üst. */
export const SiteBandiSemasi = z.strictObject({ altKurus: Kurus, ustKurus: Kurus }).refine((b) => b.altKurus < b.ustKurus);
export const KdvOraniSemasi = z.int().min(0).max(10_000);

/** Kalibrasyon alanları; hiçbirinin varsayılanı yok. */
const KalibrasyonAlanlari = {
  paraBirimi: Para,
  bazYil: Yil,
  saatlikKurus: Kurus,
  /** null: ek işte taban yok. */
  asgariEkIsKurus: Kurus.nullable(),
  yuvarlamaKurus: Kurus,
  yuvarlamaYonu: z.enum(['yukari', 'en_yakin']),
  /** Aciliyet çarpanı (> 10000 bp); null: acil iş fiyatlanmaz. */
  aciliyetBp: z.int().min(10_001).max(1_000_000).nullable(),
  /** Yıl → bazYil'e taşıma çarpanı (bp). Çarpanı olmayan yılın kararı emsal sayılmaz. */
  yilCarpanlari: z.record(z.string().regex(/^\d{4}$/), Bp),
  /** Bakıma dahil kalemler; boşsa hiçbir talep bakım kapsamında sayılmaz. */
  bakimKapsami: z.array(BakimKapsamSatiri).max(30),
  /** Senaryo cevabı (kuruş); null ya da eksik: cevapsız. */
  cevaplar: z.partialRecord(SenaryoKoduSemasi, Kurus.nullable()),
  /** Yeni site bedeli bantları: panelsiz ve panelli. */
  siteBantlari: z.strictObject({ backendsiz: SiteBandiSemasi, backendli: SiteBandiSemasi }),
  /** Yıllık bakım tarifesi; null: tarife yok (bakım satırın tutarıyla önerilir). */
  bakimTarifesi: z.strictObject({ paraBirimi: Para, backendsizKurus: Kurus, backendliKurus: Kurus }).nullable(),
  /** Faturalı işte gösterilen KDV oranı (bp); null: gösterilmez. */
  kdvOraniBp: KdvOraniSemasi.nullable(),
};

/** Kısmi kalibrasyon (Kalibrasyon ekranı taslağı): gönderilen alan geçerli olmalı, eksik alan serbest. */
export const KalibrasyonTaslagiSemasi = z.strictObject(KalibrasyonAlanlari).partial();
export const KalibrasyonGirdisiSemasi = z.strictObject(KalibrasyonAlanlari);
export type KalibrasyonTaslagi = z.infer<typeof KalibrasyonTaslagiSemasi>;
export type KalibrasyonGirdisi = z.infer<typeof KalibrasyonGirdisiSemasi>;

export const HucreKaynagiSemasi = z.enum(['senaryo', 'oran', 'emsal', 'yok']);
export const KatalogHucresiSemasi = z.strictObject({
  kalem: KalemKoduSemasi.exclude(['diger']),
  karmasiklik: KarmasiklikSemasi,
  birimKurus: Kurus.nullable(),
  kaynak: HucreKaynagiSemasi,
  eforBandi: EforBandiSemasi.nullable(),
});
export const KatalogSemasi = z.strictObject({
  surum: z.int().min(1),
  ...KalibrasyonAlanlari,
  hucreler: z.array(KatalogHucresiSemasi).max(60),
});
export type KatalogHucresi = z.infer<typeof KatalogHucresiSemasi>;
export type Katalog = z.infer<typeof KatalogSemasi>;

/** Senaryo kontrolü: cevap ile önerilen katalogun aynı iş için hesapladığı bedel. */
export const SenaryoKontrolSatiriSemasi = z.strictObject({
  kod: SenaryoKoduSemasi, cevapKurus: Kurus.nullable(), hesapKurus: Kurus.nullable(),
});

export const FiyatKalemiSemasi = z.strictObject({
  kalem: KalemKoduSemasi, adet: Adet, karmasiklik: KarmasiklikSemasi, eforBandi: EforBandiSemasi.optional(),
});
export const FiyatGirdisiSemasi = z.strictObject({
  kalemler: z.array(FiyatKalemiSemasi).min(1).max(FIYAT_KALEM_AZAMI),
  acil: z.boolean(),
});
export type FiyatGirdisi = z.infer<typeof FiyatGirdisiSemasi>;

export const FiyatDayanagiSemasi = z.enum(['emsalli', 'kataloglu', 'yalniz_efor']);
export type FiyatDayanagi = z.infer<typeof FiyatDayanagiSemasi>;

export const FiyatSatiriSemasi = z.strictObject({
  kalem: KalemKoduSemasi, adet: Adet, karmasiklik: KarmasiklikSemasi,
  eforBandi: EforBandiSemasi,
  /** Katalog birimi; boş hücre ve `diger`'de null. */
  birimKurus: Kurus.nullable(),
  satirKurus: Kurus, altKurus: Kurus, ustKurus: Kurus,
  dayanak: FiyatDayanagiSemasi,
  emsalAdedi: Sayi,
  /** Yalnız gösterilir; fiyatı değiştirmez. */
  emsalMedyaniKurus: Kurus.nullable(),
});
export type FiyatSatiri = z.infer<typeof FiyatSatiriSemasi>;

export const FiyatTeklifiSemasi = z.strictObject({
  tur: z.literal('fiyat'),
  katalogSurumu: z.int().min(1),
  paraBirimi: Para,
  satirlar: z.array(FiyatSatiriSemasi).min(1).max(FIYAT_KALEM_AZAMI),
  aciliyetKurus: Sayi.nullable(),
  asgariUygulandi: z.boolean(),
  onerilenKurus: Kurus, altKurus: Kurus, ustKurus: Kurus,
  emsalAdedi: Sayi,
  dayanak: FiyatDayanagiSemasi,
});
export const FiyatSonucuSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('kalibrasyon_gerekli') }),
  z.strictObject({
    tur: z.literal('hata'), kod: z.enum(['efor_gerekli', 'aciliyet_tanimsiz']),
    satirlar: z.array(z.int().nonnegative()).max(FIYAT_KALEM_AZAMI).optional(),
  }),
  FiyatTeklifiSemasi,
]);
export type FiyatTeklifi = z.infer<typeof FiyatTeklifiSemasi>;
export type FiyatSonucu = z.infer<typeof FiyatSonucuSemasi>;

export const FiyatKarariDurumuSemasi = z.enum(['oneri', 'onaylandi', 'reddedildi', 'teklif_yazildi']);
export const MusteriSonucuSemasi = z.enum(['kabul', 'red']);

// Onay kutusu kart verileri (birleşime `oneri.ts` bağlar). Bu kartlar `eylemler` taşımaz.
export const FiyatOneriTuruSemasi = z.enum(['ek_is_fiyati', 'katalog_guncelleme', 'teklif_taksidi', 'site_fiyati']);
export const FiyatEylemiSemasi = z.enum([
  'showcase_ek_is_teklifi', 'katalog_onayi', 'showcase_taksit', 'site_fiyat_onayi', 'showcase_ana_teklif',
]);
export type FiyatOneriTuru = z.infer<typeof FiyatOneriTuruSemasi>;
const FiyatAlanlari = FiyatTeklifiSemasi.omit({ tur: true }).shape;
export const EkIsFiyatVerisiSemasi = z.strictObject({
  tur: z.literal('ek_is_fiyati'), eylem: z.literal('showcase_ek_is_teklifi'),
  kararRef: FiyatRefSemasi, ustTeklifId: Kimlik.nullable(), ...FiyatAlanlari,
  /** Katalogdaki KDV oranı (yalnız gösterim); eski kartta yok. */
  kdvOraniBp: KdvOraniSemasi.nullable().optional(),
});
export const KatalogGuncellemeHucresiSemasi = z.strictObject({
  kalem: KalemKoduSemasi.exclude(['diger']), karmasiklik: KarmasiklikSemasi,
  mevcutKurus: Kurus.nullable(), oneriKurus: Kurus, ornekAdedi: z.int().min(1),
});
export const KatalogGuncellemeVerisiSemasi = z.strictObject({
  tur: z.literal('katalog_guncelleme'), eylem: z.literal('katalog_onayi'),
  surum: z.int().min(1), ay: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),
  hucreler: z.array(KatalogGuncellemeHucresiSemasi).min(1).max(60),
});
export const TeklifTaksidiVerisiSemasi = z.strictObject({
  tur: z.literal('teklif_taksidi'), eylem: z.literal('showcase_taksit'),
  teklifId: Kimlik, toplamKurus: Kurus, paraBirimi: Para,
});
export type EkIsFiyatVerisi = z.infer<typeof EkIsFiyatVerisiSemasi>;
export type KatalogGuncellemeHucresi = z.infer<typeof KatalogGuncellemeHucresiSemasi>;
export type KatalogGuncellemeVerisi = z.infer<typeof KatalogGuncellemeVerisiSemasi>;
export type TeklifTaksidiVerisi = z.infer<typeof TeklifTaksidiVerisiSemasi>;
export type FiyatKartVerisi = EkIsFiyatVerisi | KatalogGuncellemeVerisi | TeklifTaksidiVerisi;

/** Onay kutusu girdileri; `bakim.ts` `OneriGirdisiSemasi`'ne ekler. */
export const FIYAT_GIRDILERI = [
  z.strictObject({
    eylem: z.literal('showcase_ek_is_teklifi'), tutar: Kurus, etiket: DuzeltmeEtiketiSemasi.nullable(),
    baslik: z.string().trim().min(1).max(300), gecerlilik: Gun.nullable(),
    /** Faturalı iş: ödemesi fatura kuyruğuna düşer. */
    faturali: z.boolean().optional(),
  }),
  z.strictObject({ eylem: z.literal('katalog_onayi') }),
  z.strictObject({
    eylem: z.literal('showcase_taksit'),
    taksitler: z.array(z.strictObject({ tutar: Kurus, vade: Gun })).min(1).max(FIYAT_TAKSIT_AZAMI),
  }),
  z.strictObject({ eylem: z.literal('site_fiyat_onayi'), tutar: Kurus, faturali: z.boolean() }),
  /** Site kartından Showcase ana teklif taslağı; müşterisiz kartta `musteriId` ile müşteri seçilir. */
  z.strictObject({
    eylem: z.literal('showcase_ana_teklif'), tutar: Kurus, faturali: z.boolean(),
    baslik: z.string().trim().min(1).max(300), gecerlilik: Gun.nullable(), musteriId: Kimlik.optional(),
  }),
] as const;
export type FiyatOneriGirdisi = z.infer<(typeof FIYAT_GIRDILERI)[number]>;

// RPC.
const Bos = z.strictObject({});
export const FiyatKalibrasyonDurumuSemasi = z.enum(['yok', 'taslak', 'oneri_bekliyor', 'tamam']);
export const FiyatDurumSonucuSemasi = z.strictObject({
  /** Kayıt modu: true, katalog boş. */
  gizli: z.boolean(),
  kalibrasyon: FiyatKalibrasyonDurumuSemasi,
  etkinSurum: z.int().min(1).nullable(),
  katalog: KatalogSemasi.nullable(),
});
export const FiyatKalibrasyonAlSonucuSemasi = z.strictObject({
  girdi: KalibrasyonTaslagiSemasi.nullable(),
  /** ofis.yaml `fiyat.kalibrasyonOnDolgu`: kayıtlı alanı olmayan form alanlarının ön dolgusu; kayıt modunda yok. */
  onDolgu: KalibrasyonTaslagiSemasi.optional(),
});
export const FiyatKalibrasyonKaydetParamsSemasi = z.strictObject({ girdi: KalibrasyonTaslagiSemasi });
export const FiyatKalibrasyonKaydetSonucuSemasi = z.strictObject({ eksikler: z.array(z.string().max(64)).max(30) });
export const FiyatKatalogOneriSonucuSemasi = z.strictObject({
  surum: z.int().min(1), hash: KatalogOzetiSemasi, onayId: z.uuid(), katalog: KatalogSemasi,
  senaryoKontrol: z.array(SenaryoKontrolSatiriSemasi).max(SenaryoKoduSemasi.options.length),
});
export const FiyatKatalogOnaylaParamsSemasi = z.strictObject({ surum: z.int().min(1), onayId: z.uuid(), hash: KatalogOzetiSemasi });
export const FiyatKatalogOnaylaSonucuSemasi = z.strictObject({ etkinSurum: z.int().min(1) });
export const FiyatKarariSatiriSemasi = z.strictObject({
  ref: FiyatRefSemasi,
  musteriId: Kimlik,
  olusturmaAt: GozlemZamaniSemasi,
  katalogSurumu: z.int().min(1),
  onerilenKurus: Kurus,
  onaylananKurus: Kurus.nullable(),
  duzeltmeEtiketi: DuzeltmeEtiketiSemasi.nullable(),
  durum: FiyatKarariDurumuSemasi,
  musteriSonucu: MusteriSonucuSemasi.nullable(),
  teklifId: Kimlik.nullable(),
  dayanak: FiyatDayanagiSemasi,
  /** Kararın kendi para birimi (katalog sürümleri arasında değişebilir). */
  paraBirimi: Para,
});
export const FiyatKararlarParamsSemasi = z.strictObject({
  musteriId: Kimlik.optional(), limit: z.int().min(1).max(FIYAT_KARAR_AZAMI).optional(),
});
export const FiyatKararlarSonucuSemasi = z.strictObject({
  gizli: z.boolean(), kararlar: z.array(FiyatKarariSatiriSemasi).max(FIYAT_KARAR_AZAMI),
});

export const FIYAT_SEMALARI = {
  'fiyat.durum': { params: Bos, sonuc: FiyatDurumSonucuSemasi },
  'fiyat.kalibrasyonAl': { params: Bos, sonuc: FiyatKalibrasyonAlSonucuSemasi },
  'fiyat.kalibrasyonKaydet': { params: FiyatKalibrasyonKaydetParamsSemasi, sonuc: FiyatKalibrasyonKaydetSonucuSemasi },
  'fiyat.katalogOner': { params: Bos, sonuc: FiyatKatalogOneriSonucuSemasi },
  'fiyat.katalogOnayla': { params: FiyatKatalogOnaylaParamsSemasi, sonuc: FiyatKatalogOnaylaSonucuSemasi },
  'fiyat.hesapla': { params: FiyatGirdisiSemasi, sonuc: FiyatSonucuSemasi },
  'fiyat.kararlar': { params: FiyatKararlarParamsSemasi, sonuc: FiyatKararlarSonucuSemasi },
} as const satisfies Record<FiyatMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type HucreKaynagi = z.infer<typeof HucreKaynagiSemasi>;
export type SenaryoKontrolSatiri = z.infer<typeof SenaryoKontrolSatiriSemasi>;
export type FiyatKarariDurumu = z.infer<typeof FiyatKarariDurumuSemasi>;
export type MusteriSonucu = z.infer<typeof MusteriSonucuSemasi>;
export type FiyatKalibrasyonDurumu = z.infer<typeof FiyatKalibrasyonDurumuSemasi>;
export type FiyatDurumSonucu = z.infer<typeof FiyatDurumSonucuSemasi>;
export type FiyatKatalogOneriSonucu = z.infer<typeof FiyatKatalogOneriSonucuSemasi>;
export type FiyatKatalogOnaylaParams = z.infer<typeof FiyatKatalogOnaylaParamsSemasi>;
export type FiyatKarariSatiri = z.infer<typeof FiyatKarariSatiriSemasi>;
export type FiyatKararlarParams = z.infer<typeof FiyatKararlarParamsSemasi>;
export type FiyatKararlarSonucu = z.infer<typeof FiyatKararlarSonucuSemasi>;

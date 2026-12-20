// Müşteri yansıması: Showcase tam kesitinin (`GET /api/office/v1/ledger`) yerel kopyası üzerinden salt-okunur
// liste ve detay. Model çağrısı yok. Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import {
  FinansHataKoduSemasi, FinansTarihSemasi, HizmetTuruSemasi, OdemeDurumuSemasi, ParaBirimiToplamlariSemasi,
  VadeTutarSemasi,
} from './finans.js';
import { OdemeTahsilatiSemasi } from './kur.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const MUSTERI_METOTLARI = ['musteri.liste', 'musteri.detay', 'musteri.esitle', 'musteri.finansDokumu'] as const;
export type MusteriMetodu = (typeof MUSTERI_METOTLARI)[number];

export const MUSTERI_HATA_KODLARI = ['musteri_yok'] as const;
export type MusteriHataKodu = (typeof MUSTERI_HATA_KODLARI)[number];

export const MUSTERI_LISTE_AZAMI = 500;
export const MUSTERI_ODEME_AZAMI = 300;
export const MUSTERI_HIZMET_AZAMI = 1000;
export const MUSTERI_TEKLIF_AZAMI = 500;
export const MUSTERI_FATURA_AZAMI = 300;
/** Finans dökümü: açık alacak ve tahsilat satırı sınırı (toplamlar sınırdan önce hesaplanır). */
export const FINANS_DOKUMU_ALACAK_AZAMI = 500;
export const FINANS_DOKUMU_TAHSILAT_AZAMI = 500;

/** 36 karakterlik tireli hex; sürüm biti denetlenmez (Showcase sözleşmesi). */
export const MUSTERI_KIMLIK_DESENI = /^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$/;
export const MusteriKimligiSemasi = z.string().regex(MUSTERI_KIMLIK_DESENI);

export const MusteriIliskisiSemasi = z.enum(['dogrudan', 'ortak_uzerinden', 'ic_marka']);
export const HesapSahibiSemasi = z.enum(['biz', 'musteri', 'bilinmiyor']);
export const OdeyenSemasi = z.enum(['biz', 'musteri', 'bilinmiyor']);
export const YansitmaKipiSemasi = z.enum(['ayri', 'bakima_dahil', 'yok', 'dogrulanacak']);
export const TeklifDurumuSemasi = z.enum(['taslak', 'gonderildi', 'kabul', 'red']);
/** Kesit v5 teklif türü: ana iş, ek iş, bakım. */
export const TeklifTuruSemasi = z.enum(['ana', 'ek_is', 'bakim']);
/** Showcase fatura kaydı (kesit v4); belge GİB'e bağlanmaz, elle girilir. `fatura.ts` buradan alır (döngü olmasın). */
export const FaturaBelgeTuruSemasi = z.enum(['e_arsiv', 'e_fatura', 'kagit', 'serbest_meslek_makbuzu']);
export const FaturaDurumuSemasi = z.enum(['taslak', 'kesildi', 'iptal']);

/** guncel: son çekim taze; eski: hedef değişti, son deneme başarısız ya da süre geçti; erisim_yok: hiç çekilmedi. */
export const MusteriYansimaDurumuSemasi = z.enum(['guncel', 'eski', 'erisim_yok']);

/** Kesit çekim hataları + `yerel_yazim`: kesit geldi ama yerel yazım geri alındı (eski nesil duruyor). */
export const MusteriSonHataKoduSemasi = z.enum([...FinansHataKoduSemasi.options, 'yerel_yazim']);

export const MusteriSonHataSemasi = z.strictObject({
  kod: MusteriSonHataKoduSemasi,
  zamanMs: GozlemZamaniSemasi,
});

export const MusteriSonrakiYenilemeSemasi = z.strictObject({
  hizmetId: MusteriKimligiSemasi,
  tur: HizmetTuruSemasi,
  bitisGun: FinansTarihSemasi,
  /** bitisGun − bugün (İstanbul); geçmişse negatif. */
  kalanGun: z.int(),
  odeyen: OdeyenSemasi,
});

export const MusteriListeSatiriSemasi = z.strictObject({
  id: MusteriKimligiSemasi,
  ad: z.string().max(300),
  sirket: z.string().max(300).nullable(),
  crmDurumu: z.string().min(1).max(40),
  /** null: belirlenmedi. */
  iliski: MusteriIliskisiSemasi.nullable(),
  arsivli: z.boolean(),
  kaynaktaSilindi: z.boolean(),
  hizmetAdedi: z.int().nonnegative(),
  /** Etkin kalemlerden hesap sahibi, ödeyen ya da yansıtması belirsiz olanlar. */
  sahiplikBelirsizAdedi: z.int().nonnegative(),
  sonrakiYenileme: MusteriSonrakiYenilemeSemasi.nullable(),
  /** TRY/USD/EUR dışındaki tutarlı kalemler `digerParaAdedi` alanında sayılır. */
  acikAlacak: ParaBirimiToplamlariSemasi,
  gecikmisOdemeAdedi: z.int().nonnegative(),
  /** Belgesi kesilmemiş (taslak ya da faturasız, muaf değil) alacak sayısı; kesit v4 öncesi 0. */
  kesilmemisFaturaAdedi: z.int().nonnegative().optional(),
});

export const MusteriHizmetSatiriSemasi = z.strictObject({
  id: MusteriKimligiSemasi,
  tur: HizmetTuruSemasi,
  etiket: z.string().max(300).nullable(),
  saglayici: z.string().max(200).nullable(),
  donemBaslangic: FinansTarihSemasi.nullable(),
  donemBitis: FinansTarihSemasi,
  kalanGun: z.int(),
  donemYil: z.int().min(1).max(100),
  tutar: VadeTutarSemasi.nullable(),
  hesapSahibi: HesapSahibiSemasi,
  odeyen: OdeyenSemasi,
  yansitma: YansitmaKipiSemasi,
  aktif: z.boolean(),
  kaynaktaSilindi: z.boolean(),
});

export const MusteriOdemeSatiriSemasi = z.strictObject({
  id: MusteriKimligiSemasi,
  hizmetId: MusteriKimligiSemasi.nullable(),
  aciklama: z.string().max(500),
  /** Saklanan durum. */
  durum: OdemeDurumuSemasi,
  vade: FinansTarihSemasi,
  kalanGun: z.int(),
  /** Açık ve vadesi geçmiş (saklanan `gecikti` ya da `bekliyor` + geçmiş vade). */
  gecikmis: z.boolean(),
  odemeTarihi: FinansTarihSemasi.nullable(),
  tutar: VadeTutarSemasi.nullable(),
  kaynaktaSilindi: z.boolean(),
  /** Bağlı iptal olmayan fatura; yoksa null. */
  fatura: z.strictObject({
    id: MusteriKimligiSemasi, durum: FaturaDurumuSemasi, belgeNo: z.string().max(64).nullable(),
  }).nullable().optional(),
  faturaMuaf: z.boolean().optional(),
  /** Döviz alacağı TL tahsil edildiyse (kesit v6); yoksa alan yok. */
  tahsilat: OdemeTahsilatiSemasi.optional(),
});

export const MusteriFaturaSatiriSemasi = z.strictObject({
  id: MusteriKimligiSemasi,
  tur: FaturaBelgeTuruSemasi,
  durum: FaturaDurumuSemasi,
  belgeNo: z.string().max(64).nullable(),
  belgeTarihi: FinansTarihSemasi.nullable(),
  toplam: VadeTutarSemasi.nullable(),
  /** Faturaya bağlı alacak sayısı (iptalde bağlar boşalır). */
  odemeAdedi: z.int().nonnegative(),
  kaynaktaSilindi: z.boolean(),
});

export const MusteriTeklifSatiriSemasi = z.strictObject({
  id: MusteriKimligiSemasi,
  baslik: z.string().max(300),
  durum: TeklifDurumuSemasi,
  toplam: VadeTutarSemasi.nullable(),
  gecerlilik: FinansTarihSemasi.nullable(),
  olusturmaAt: GozlemZamaniSemasi.nullable(),
  kaynaktaSilindi: z.boolean(),
  /** Kesit v5; eski kesitte yok. */
  tur: TeklifTuruSemasi.nullable().optional(),
  ustTeklifId: MusteriKimligiSemasi.nullable().optional(),
});

export const MusteriListeParamsSemasi = z.strictObject({ kapsam: z.enum(['etkin', 'tumu']).optional() });
export const MusteriListeSonucuSemasi = z.strictObject({
  /** Kayıt modu: true ve liste boş. */
  gizli: z.boolean(),
  durum: MusteriYansimaDurumuSemasi,
  /** Kaynak kesitin anı (`snapshot_at`). */
  kesitAt: GozlemZamaniSemasi.nullable(),
  /** Son başarılı çekim. */
  cekildiAt: GozlemZamaniSemasi.nullable(),
  nesil: z.int().nonnegative(),
  esitleniyor: z.boolean(),
  sonHata: MusteriSonHataSemasi.nullable(),
  musteriler: z.array(MusteriListeSatiriSemasi).max(MUSTERI_LISTE_AZAMI),
  kirpildi: z.boolean().optional(),
});

export const MusteriDetayParamsSemasi = z.strictObject({ musteriId: MusteriKimligiSemasi });
export const MusteriDetaySonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  kesitAt: GozlemZamaniSemasi.nullable(),
  cekildiAt: GozlemZamaniSemasi.nullable(),
  /** Kayıt modunda null. */
  musteri: MusteriListeSatiriSemasi.nullable(),
  hizmetler: z.array(MusteriHizmetSatiriSemasi).max(MUSTERI_HIZMET_AZAMI),
  odemeler: z.array(MusteriOdemeSatiriSemasi).max(MUSTERI_ODEME_AZAMI),
  odemeToplamAdedi: z.int().nonnegative(),
  teklifler: z.array(MusteriTeklifSatiriSemasi).max(MUSTERI_TEKLIF_AZAMI),
  faturalar: z.array(MusteriFaturaSatiriSemasi).max(MUSTERI_FATURA_AZAMI).optional(),
  /** Hizmet ya da teklif sınırı ya da yanıt bayt bütçesi aşıldı. */
  kirpildi: z.boolean().optional(),
});

export const MusteriEsitleParamsSemasi = z.strictObject({});
export const MusteriEsitleSonucuSemasi = z.strictObject({
  durum: MusteriYansimaDurumuSemasi,
  kesitAt: GozlemZamaniSemasi.nullable(),
  cekildiAt: GozlemZamaniSemasi.nullable(),
  nesil: z.int().nonnegative(),
  /** Bu çekim yeni nesil yazdı mı. */
  degisti: z.boolean(),
  sonHata: MusteriSonHataSemasi.nullable(),
});

/** Döküm satırı müşteri alanları; ad yansımada yoksa boş. */
const DokumMusteriAlanlari = {
  musteriId: MusteriKimligiSemasi,
  musteriAd: z.string().max(300),
  musteriArsivli: z.boolean(),
};
export const FinansDokumuOdemeSatiriSemasi = MusteriOdemeSatiriSemasi.extend(DokumMusteriAlanlari);
export const FinansDokumuHizmetSatiriSemasi = MusteriHizmetSatiriSemasi.extend(DokumMusteriAlanlari);

/** 30 gün sınırı olmadan tüm açık alacaklar, etkin hizmet bitişleri ve tahsilatlar (yalnız yerel yansıma). */
export const MusteriFinansDokumuParamsSemasi = z.strictObject({});
export const MusteriFinansDokumuSonucuSemasi = z.strictObject({
  /** Kayıt modu: true, listeler boş. */
  gizli: z.boolean(),
  durum: MusteriYansimaDurumuSemasi,
  kesitAt: GozlemZamaniSemasi.nullable(),
  cekildiAt: GozlemZamaniSemasi.nullable(),
  nesil: z.int().nonnegative(),
  sonHata: MusteriSonHataSemasi.nullable(),
  /** Gecikmiş önce, sonra vade artan. */
  alacaklar: z.array(FinansDokumuOdemeSatiriSemasi).max(FINANS_DOKUMU_ALACAK_AZAMI),
  alacakToplamAdedi: z.int().nonnegative(),
  gecikmisAdedi: z.int().nonnegative(),
  /** Kırpmadan önce tüm açık alacaklardan; para birimleri ayrı. */
  acikToplam: ParaBirimiToplamlariSemasi,
  gecikmisToplam: ParaBirimiToplamlariSemasi,
  /** Etkin hizmetler dönem bitişi artan. */
  yenilemeler: z.array(FinansDokumuHizmetSatiriSemasi).max(MUSTERI_HIZMET_AZAMI),
  yenilemeToplamAdedi: z.int().nonnegative(),
  /** Ödenmişler, en yeni önce. */
  tahsilatlar: z.array(FinansDokumuOdemeSatiriSemasi).max(FINANS_DOKUMU_TAHSILAT_AZAMI),
  tahsilatToplamAdedi: z.int().nonnegative(),
  /** Satır sınırı ya da yanıt bayt bütçesi aşıldı. */
  kirpildi: z.boolean().optional(),
});

/** `musteri.guncellendi` olay yükü: yalnız sayı ve bayrak; fazladan alan (ad, tutar) yazımdan önce reddedilir. */
export const MusteriGuncellendiOlaySemasi = z.strictObject({
  type: z.literal('musteri.guncellendi'),
  ts: z.number(),
  basarili: z.boolean(),
  degisti: z.boolean(),
  nesil: z.int().nonnegative(),
  musteriAdedi: z.int().nonnegative(),
  hizmetAdedi: z.int().nonnegative(),
  odemeAdedi: z.int().nonnegative(),
  teklifAdedi: z.int().nonnegative(),
});

export const MUSTERI_SEMALARI = {
  'musteri.liste': { params: MusteriListeParamsSemasi, sonuc: MusteriListeSonucuSemasi },
  'musteri.detay': { params: MusteriDetayParamsSemasi, sonuc: MusteriDetaySonucuSemasi },
  'musteri.esitle': { params: MusteriEsitleParamsSemasi, sonuc: MusteriEsitleSonucuSemasi },
  'musteri.finansDokumu': { params: MusteriFinansDokumuParamsSemasi, sonuc: MusteriFinansDokumuSonucuSemasi },
} as const satisfies Record<MusteriMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type MusteriIliskisi = z.infer<typeof MusteriIliskisiSemasi>;
export type HesapSahibi = z.infer<typeof HesapSahibiSemasi>;
export type Odeyen = z.infer<typeof OdeyenSemasi>;
export type YansitmaKipi = z.infer<typeof YansitmaKipiSemasi>;
export type TeklifDurumu = z.infer<typeof TeklifDurumuSemasi>;
export type TeklifTuru = z.infer<typeof TeklifTuruSemasi>;
export type FaturaBelgeTuru = z.infer<typeof FaturaBelgeTuruSemasi>;
export type FaturaDurumu = z.infer<typeof FaturaDurumuSemasi>;
export type MusteriFaturaSatiri = z.infer<typeof MusteriFaturaSatiriSemasi>;
export type MusteriYansimaDurumu = z.infer<typeof MusteriYansimaDurumuSemasi>;
export type MusteriSonHataKodu = z.infer<typeof MusteriSonHataKoduSemasi>;
export type MusteriSonHata = z.infer<typeof MusteriSonHataSemasi>;
export type MusteriSonrakiYenileme = z.infer<typeof MusteriSonrakiYenilemeSemasi>;
export type MusteriListeSatiri = z.infer<typeof MusteriListeSatiriSemasi>;
export type MusteriHizmetSatiri = z.infer<typeof MusteriHizmetSatiriSemasi>;
export type MusteriOdemeSatiri = z.infer<typeof MusteriOdemeSatiriSemasi>;
export type MusteriTeklifSatiri = z.infer<typeof MusteriTeklifSatiriSemasi>;
export type MusteriListeParams = z.infer<typeof MusteriListeParamsSemasi>;
export type MusteriListeSonucu = z.infer<typeof MusteriListeSonucuSemasi>;
export type MusteriDetayParams = z.infer<typeof MusteriDetayParamsSemasi>;
export type MusteriDetaySonucu = z.infer<typeof MusteriDetaySonucuSemasi>;
export type MusteriEsitleParams = z.infer<typeof MusteriEsitleParamsSemasi>;
export type MusteriEsitleSonucu = z.infer<typeof MusteriEsitleSonucuSemasi>;
export type FinansDokumuOdemeSatiri = z.infer<typeof FinansDokumuOdemeSatiriSemasi>;
export type FinansDokumuHizmetSatiri = z.infer<typeof FinansDokumuHizmetSatiriSemasi>;
export type MusteriFinansDokumuParams = z.infer<typeof MusteriFinansDokumuParamsSemasi>;
export type MusteriFinansDokumuSonucu = z.infer<typeof MusteriFinansDokumuSonucuSemasi>;
export type MusteriGuncellendiOlay = z.infer<typeof MusteriGuncellendiOlaySemasi>;

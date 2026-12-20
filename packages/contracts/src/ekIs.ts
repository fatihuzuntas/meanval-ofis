// İş Kabul ek iş modu: serbest metinden kapsam çıkarımı (`ekIs.kapsam`) ve fiyat kartı açma (`ekIs.kartAc`).
// Model yalnız kalem kodu, adet ve karmaşıklık önerir; saat, fiyat ve efor üretmez. Müşteri adı, alan adı ve
// tutar modele gitmez (host kimlik ve tutar maskesi). Fiyat yalnız etkin katalogdan hesaplanır.
// Bu dosya oneri.ts'i ve rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import { FIYAT_KALEM_AZAMI, FiyatGirdisiSemasi, KalemKoduSemasi, KarmasiklikSemasi } from './fiyat.js';
import { MusteriKimligiSemasi as Kimlik } from './musteri.js';

export const EK_IS_METOTLARI = ['ekIs.kapsam', 'ekIs.kartAc'] as const;
export type EkIsMetodu = (typeof EK_IS_METOTLARI)[number];

export const EK_IS_HATA_KODLARI = ['musteri_yok', 'girdi_gecersiz', 'aciliyet_tanimsiz', 'kayit_modu'] as const;
export type EkIsHataKodu = (typeof EK_IS_HATA_KODLARI)[number];

export const EK_IS_METIN_AZAMI = 4000;
/** Model soruları (en çok 3) ve bakım kapsamı şablon soruları (kalem başına bir). */
export const EK_IS_SORU_AZAMI = 3 + FIYAT_KALEM_AZAMI;

export const EkIsFormNedeniSemasi = z.enum(['saglayici_yok', 'limit', 'hata', 'gecersiz', 'sizinti', 'bos']);

export const EkIsKapsamParamsSemasi = z.strictObject({
  musteriId: Kimlik,
  metin: z.string().trim().min(1).max(EK_IS_METIN_AZAMI),
});

const Adet = z.int().min(1).max(20);
/** Yerelde geri çevrilmiş metin (kimlik yer tutucuları açılır); yalnız ekranda gösterilir. */
const YerelMetin = z.string().max(EK_IS_METIN_AZAMI);

export const EkIsKapsamKalemiSemasi = z.strictObject({
  kalem: KalemKoduSemasi,
  adet: Adet,
  karmasiklik: KarmasiklikSemasi,
  belirsizlik: YerelMetin.nullable(),
  kanit: YerelMetin.nullable(),
  /** Müşterinin bakımı `tamam` ve kalem katalogdaki bakım kapsamına uyuyor: fiyatlanmaz. */
  bakimKapsaminda: z.boolean(),
});

export const EkIsKapsamSonucuSemasi = z.discriminatedUnion('tur', [
  z.strictObject({
    tur: z.literal('kapsam'),
    kalemler: z.array(EkIsKapsamKalemiSemasi).max(FIYAT_KALEM_AZAMI),
    sorular: z.array(YerelMetin).max(EK_IS_SORU_AZAMI),
    /** Modelin izin listesi dışında ürettiği (saat, fiyat, efor gibi) ve atılan alan sayısı. */
    atilanAdet: z.int().nonnegative(),
  }),
  z.strictObject({ tur: z.literal('form'), neden: EkIsFormNedeniSemasi }),
]);

export const EkIsKartAcParamsSemasi = z.strictObject({
  musteriId: Kimlik,
  ustTeklifId: Kimlik.nullable(),
  kaynak: z.enum(['model', 'form']),
  kalemler: FiyatGirdisiSemasi.shape.kalemler,
  acil: z.boolean(),
});

/** Bakım kapsamında kalan satır (`sira` istekteki kalem sırası, 0 tabanlı). */
export const EkIsBakimMaddesiSemasi = z.strictObject({
  sira: z.int().nonnegative(), kalem: KalemKoduSemasi, adet: Adet, karmasiklik: KarmasiklikSemasi,
});

export const EkIsKartAcSonucuSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('kart'), oneriId: z.int().positive() }),
  z.strictObject({ tur: z.literal('bakim_kapsaminda'), maddeler: z.array(EkIsBakimMaddesiSemasi).min(1).max(FIYAT_KALEM_AZAMI) }),
  z.strictObject({ tur: z.literal('kalibrasyon_gerekli') }),
  /** Efor bandı zorunlu satırlar (katalogda birimi olmayan hücre ya da `diger`); istekteki sıra. */
  z.strictObject({ tur: z.literal('efor_gerekli'), satirlar: z.array(z.int().nonnegative()).min(1).max(FIYAT_KALEM_AZAMI) }),
]);

export const EK_IS_SEMALARI = {
  'ekIs.kapsam': { params: EkIsKapsamParamsSemasi, sonuc: EkIsKapsamSonucuSemasi },
  'ekIs.kartAc': { params: EkIsKartAcParamsSemasi, sonuc: EkIsKartAcSonucuSemasi },
} as const satisfies Record<EkIsMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type EkIsFormNedeni = z.infer<typeof EkIsFormNedeniSemasi>;
export type EkIsKapsamParams = z.infer<typeof EkIsKapsamParamsSemasi>;
export type EkIsKapsamKalemi = z.infer<typeof EkIsKapsamKalemiSemasi>;
export type EkIsKapsamSonucu = z.infer<typeof EkIsKapsamSonucuSemasi>;
export type EkIsKartAcParams = z.infer<typeof EkIsKartAcParamsSemasi>;
export type EkIsBakimMaddesi = z.infer<typeof EkIsBakimMaddesiSemasi>;
export type EkIsKartAcSonucu = z.infer<typeof EkIsKartAcSonucuSemasi>;

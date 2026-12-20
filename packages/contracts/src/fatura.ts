// Fatura kuyruğu ve fatura kartları (kesit v4). GİB/e-Arşiv entegrasyonu yok: belge türü, numara, tarih ve
// ETTN elle girilir; Showcase'e yazım Onay kutusundan tek tık onayla gider. Model çağrısı yok.
// Bu dosya bakim.ts'i ve rpc.ts'i içe aktarmaz (bakim.ts girdileri buradan alır; döngü olmasın).
import { z } from 'zod';
import { FinansTarihSemasi as Gun, OdemeDurumuSemasi, ParaBirimiToplamlariSemasi, VadeTutarSemasi } from './finans.js';
import { FaturaBelgeTuruSemasi, FaturaDurumuSemasi, MusteriKimligiSemasi as Kimlik } from './musteri.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const FATURA_METOTLARI = ['fatura.kuyruk', 'fatura.kartAc', 'fatura.ayar', 'fatura.ayarKaydet', 'fatura.gerekli'] as const;
export type FaturaMetodu = (typeof FATURA_METOTLARI)[number];

export const FATURA_HATA_KODLARI = ['fatura_uygun_degil', 'yansima_eski'] as const;
export type FaturaHataKodu = (typeof FATURA_HATA_KODLARI)[number];

export const FATURA_KUYRUK_AZAMI = 500;
/** Taslağa ana alacakla birlikte eklenebilecek en çok alacak (Showcase sınırı 50). */
export const FATURA_EK_ODEME_AZAMI = 49;
export const FATURA_BIRLESEBILIR_AZAMI = 20;
/** Toplu "fatura gerekmez" kartının en çok alacağı (Showcase'e sıralı tek tek yazılır). */
export const FATURA_TOPLU_AZAMI = 50;

/** Showcase normalize numara: kırpılmış, büyük harf. */
export const FATURA_BELGE_NO_DESENI = /^[A-Z0-9](?:[A-Z0-9 /._-]{0,62}[A-Z0-9])?$/;
export const FaturaBelgeNoSemasi = z.string().regex(FATURA_BELGE_NO_DESENI);
/** Küçük harf UUID. */
export const FaturaEttnSemasi = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);

export const FaturaSinifiSemasi = z.enum([
  'tamam', 'kesildi_odenmedi', 'fatura_gerekmez', 'dogrulanacak', 'odendi_kesilmedi', 'bekliyor',
]);
export const FaturaDogrulamaNedeniSemasi = z.enum(['sahiplik', 'iliski', 'ortak', 'ic_marka', 'tutar_eksik']);
export const FaturaOneriTuruSemasi = z.enum(['fatura_taslagi', 'fatura_kesim', 'fatura_toplu_muaf']);
export const FaturaEylemiSemasi = z.enum([
  'showcase_fatura_taslak', 'showcase_fatura_gerekmez', 'showcase_fatura_gerekmez_kaldir',
  'showcase_fatura_kesildi', 'showcase_fatura_iptal', 'showcase_fatura_toplu_gerekmez',
]);
/** Belgesi ve işareti olmayan alacağın varsayılanı; ayar satırı yoksa `gerekmez` (şirket açılana dek). */
export const FaturaVarsayilaniSemasi = z.enum(['gerekmez', 'gerekli']);

// Kod noktası sayılır: Showcase DB `char_length` ≥ 3 ister, UTF-16 uzunluğu emojide yanıltır.
const Gerekce = z.string().trim().min(3).max(500).refine((s) => [...s].length >= 3);
const Kurus = z.int().positive();
const Adet = z.int().nonnegative();
const Para = z.string().regex(/^[A-Z]{3}$/);
const tekil = (d: readonly string[]): boolean => new Set(d.map((x) => x.toLowerCase())).size === d.length;

/** Onay kutusu girdileri; `bakim.ts` `OneriGirdisiSemasi`'ne ekler. */
export const FATURA_GIRDILERI = [
  z.strictObject({
    eylem: z.literal('showcase_fatura_taslak'), belgeTuru: FaturaBelgeTuruSemasi,
    ekOdemeIdleri: z.array(Kimlik).max(FATURA_EK_ODEME_AZAMI).refine(tekil), not: z.string().trim().min(1).max(500).nullable(),
  }),
  z.strictObject({ eylem: z.literal('showcase_fatura_gerekmez'), gerekce: Gerekce }),
  z.strictObject({ eylem: z.literal('showcase_fatura_gerekmez_kaldir') }),
  z.strictObject({
    eylem: z.literal('showcase_fatura_kesildi'), belgeTuru: FaturaBelgeTuruSemasi, belgeNo: FaturaBelgeNoSemasi, tarih: Gun,
    ettn: FaturaEttnSemasi.nullable(), kdvOraniBp: z.int().min(0).max(10_000).nullable(), kdvKurus: Adet.nullable(),
  }),
  z.strictObject({ eylem: z.literal('showcase_fatura_iptal'), gerekce: Gerekce }),
  z.strictObject({ eylem: z.literal('showcase_fatura_toplu_gerekmez'), gerekce: Gerekce }),
] as const;

const Eylemler = { eylem: FaturaEylemiSemasi, eylemler: z.array(FaturaEylemiSemasi).min(1) };
const Alacak = { odemeId: Kimlik, aciklama: z.string().max(500), tutarKurus: Kurus, vade: Gun };

export const FaturaTaslagiVerisiSemasi = z.strictObject({
  tur: z.literal('fatura_taslagi'), ...Eylemler, ...Alacak, paraBirimi: Para, odemeTarihi: Gun.nullable(),
  /** Yalnız muaf alacağın kaldırma kartında boş olabilir (muafiyet tutardan bağımsız). */
  tutarKurus: Kurus.nullable(),
  /** Kuyruktan elle açıldı (tarih ve ilişki koşulu aranmadı). */
  elle: z.boolean(),
  muaf: z.boolean(),
  /** Aynı müşteri ve para biriminde, vadesi 30 gün içinde uygun diğer alacaklar. */
  birlesebilir: z.array(z.strictObject(Alacak)).max(FATURA_BIRLESEBILIR_AZAMI),
});
export const FaturaKesimVerisiSemasi = z.strictObject({
  tur: z.literal('fatura_kesim'), ...Eylemler, faturaId: Kimlik, belgeTuru: FaturaBelgeTuruSemasi,
  tutarKurus: Kurus, paraBirimi: Para, odemeIdleri: z.array(Kimlik).max(50), not: z.string().max(500).nullable(),
});

/** Geçmiş ödemeler için tek kart: varsayılanla muaf sayılan ödenmiş alacaklar Showcase'te "fatura gerekmez" olur. */
export const FaturaTopluMuafVerisiSemasi = z.strictObject({
  tur: z.literal('fatura_toplu_muaf'), ...Eylemler,
  adet: z.int().min(1).max(FATURA_TOPLU_AZAMI),
  odemeIdleri: z.array(Kimlik).min(1).max(FATURA_TOPLU_AZAMI),
  toplam: ParaBirimiToplamlariSemasi,
  ilkOdemeTarihi: Gun.nullable(), sonOdemeTarihi: Gun.nullable(),
  /** Bu karta sığmayan, sonraki karta kalan alacak sayısı. */
  kalanAdet: Adet,
});

export const FaturaKuyrukSatiriSemasi = z.strictObject({
  odemeId: Kimlik,
  musteriId: Kimlik,
  musteriAdi: z.string().max(300),
  hizmetId: Kimlik.nullable(),
  aciklama: z.string().max(500),
  odemeDurumu: OdemeDurumuSemasi,
  tutar: VadeTutarSemasi.nullable(),
  vade: Gun,
  odemeTarihi: Gun.nullable(),
  sinif: FaturaSinifiSemasi,
  /** `dogrulanacak` satırında ilk neden; diğerlerinde null. */
  neden: FaturaDogrulamaNedeniSemasi.nullable(),
  fatura: z.strictObject({
    id: Kimlik, tur: FaturaBelgeTuruSemasi, durum: FaturaDurumuSemasi, belgeNo: z.string().max(64).nullable(), belgeTarihi: Gun.nullable(),
  }).nullable(),
  muafGerekce: z.string().max(500).nullable(),
  /** `fatura.kartAc` bu satır için kart açar/bulur (elle uygun alacak ya da taslak faturanın kesim kartı). */
  kartAcilabilir: z.boolean(),
  /** Belgesi ve işareti yok; varsayılan `gerekmez` olduğu için `fatura_gerekmez` sınıfında. */
  varsayilanMuaf: z.boolean().optional(),
  /** Kullanıcı "fatura gerekli" işaretledi ya da faturalı işten geliyor. */
  gerekli: z.boolean().optional(),
});
export const FaturaOzetSatiriSemasi = z.strictObject({ sinif: FaturaSinifiSemasi, adet: Adet, toplam: ParaBirimiToplamlariSemasi });

export const FaturaKuyrukParamsSemasi = z.strictObject({ sinif: FaturaSinifiSemasi.optional(), musteriId: Kimlik.optional() });
export const FaturaKuyrukSonucuSemasi = z.strictObject({
  /** Kayıt modu: true ve liste boş. */
  gizli: z.boolean(),
  /** Güncel v4 yansıma var mı; yoksa liste boş. */
  hazir: z.boolean(),
  kesitAt: GozlemZamaniSemasi.nullable(),
  cekildiAt: GozlemZamaniSemasi.nullable(),
  ozet: z.array(FaturaOzetSatiriSemasi).max(FaturaSinifiSemasi.options.length),
  satirlar: z.array(FaturaKuyrukSatiriSemasi).max(FATURA_KUYRUK_AZAMI),
  kirpildi: z.literal(true).optional(),
  varsayilan: FaturaVarsayilaniSemasi.optional(),
});
export const FaturaKartAcParamsSemasi = z.strictObject({ odemeId: Kimlik });
export const FaturaKartAcSonucuSemasi = z.strictObject({ oneriId: z.int().positive() });
export const FaturaAyarSonucuSemasi = z.strictObject({ gizli: z.boolean(), varsayilan: FaturaVarsayilaniSemasi });
export const FaturaAyarKaydetParamsSemasi = z.strictObject({ varsayilan: FaturaVarsayilaniSemasi });
/** `gerekli: null`: yerel işaret silinir, alacak varsayılana döner. */
export const FaturaGerekliParamsSemasi = z.strictObject({ odemeId: Kimlik, gerekli: z.boolean().nullable() });
export const FaturaGerekliSonucuSemasi = z.strictObject({ odemeId: Kimlik, gerekli: z.boolean().nullable() });

export const FATURA_SEMALARI = {
  'fatura.kuyruk': { params: FaturaKuyrukParamsSemasi, sonuc: FaturaKuyrukSonucuSemasi },
  'fatura.kartAc': { params: FaturaKartAcParamsSemasi, sonuc: FaturaKartAcSonucuSemasi },
  'fatura.ayar': { params: z.strictObject({}), sonuc: FaturaAyarSonucuSemasi },
  'fatura.ayarKaydet': { params: FaturaAyarKaydetParamsSemasi, sonuc: FaturaAyarSonucuSemasi },
  'fatura.gerekli': { params: FaturaGerekliParamsSemasi, sonuc: FaturaGerekliSonucuSemasi },
} as const satisfies Record<FaturaMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type FaturaSinifi = z.infer<typeof FaturaSinifiSemasi>;
export type FaturaDogrulamaNedeni = z.infer<typeof FaturaDogrulamaNedeniSemasi>;
export type FaturaOneriTuru = z.infer<typeof FaturaOneriTuruSemasi>;
export type FaturaEylemi = z.infer<typeof FaturaEylemiSemasi>;
export type FaturaGirdisi = z.infer<(typeof FATURA_GIRDILERI)[number]>;
export type FaturaTaslagiVerisi = z.infer<typeof FaturaTaslagiVerisiSemasi>;
export type FaturaKesimVerisi = z.infer<typeof FaturaKesimVerisiSemasi>;
export type FaturaKuyrukSatiri = z.infer<typeof FaturaKuyrukSatiriSemasi>;
export type FaturaOzetSatiri = z.infer<typeof FaturaOzetSatiriSemasi>;
export type FaturaKuyrukParams = z.infer<typeof FaturaKuyrukParamsSemasi>;
export type FaturaKuyrukSonucu = z.infer<typeof FaturaKuyrukSonucuSemasi>;
export type FaturaKartAcParams = z.infer<typeof FaturaKartAcParamsSemasi>;
export type FaturaKartAcSonucu = z.infer<typeof FaturaKartAcSonucuSemasi>;
export type FaturaVarsayilani = z.infer<typeof FaturaVarsayilaniSemasi>;
export type FaturaTopluMuafVerisi = z.infer<typeof FaturaTopluMuafVerisiSemasi>;
export type FaturaAyarSonucu = z.infer<typeof FaturaAyarSonucuSemasi>;
export type FaturaGerekliParams = z.infer<typeof FaturaGerekliParamsSemasi>;
export type FaturaGerekliSonucu = z.infer<typeof FaturaGerekliSonucuSemasi>;

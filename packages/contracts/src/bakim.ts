import { z } from 'zod';
import { FATURA_GIRDILERI } from './fatura.js';
import { FinansTarihSemasi as Gun, OdemeDurumuSemasi } from './finans.js';
import { FIYAT_GIRDILERI } from './fiyat.js';
import { KurBilgisiSemasi, KurE4Semasi } from './kur.js';
import { MusteriKimligiSemasi as Kimlik } from './musteri.js';
import { BackendDurumuSemasi, BackendKaynagiSemasi } from './musteriYerel.js';

export const BAKIM_METOTLARI = ['bakim.durum', 'bakim.serit', 'bakim.tara'] as const;
export type BakimMetodu = (typeof BAKIM_METOTLARI)[number];

export const BakimOneriTuruSemasi = z.enum(['yillik_ucret_ihlali', 'yenileme_taslagi', 'fiyat', 'tahsilat']);
export const BakimEylemiSemasi = z.enum([
  'showcase_bakim_satiri', 'showcase_erteleme', 'showcase_bakim_duzelt', 'fiyat_onayi',
  'showcase_bakim_alacagi', 'showcase_odendi', 'showcase_bol',
]);
export const BakimIhlalKoduSemasi = z.enum(['bakim_yok', 'tutar_yok', 'donem_alacagi_yok', 'donem_tahsil_edilmedi']);
export const BakimRozetiSemasi = z.enum(['tamam', 'ihlal', 'ertelendi', 'kapsam_disi', 'kok_eksik']);
export const BakimKalemTuruSemasi = z.enum(['bakim', 'biz_oder_yansit', 'musteri_oder']);
export const BakimTakvimAdimiSemasi = z.enum([
  'fiyat_onerisi', 'taslak', 'hatirlatma', 'vade', 'gecikme_7', 'gecikme_30',
  'tahsilat_taslagi', 'saglayicida_yenile', 'gozlem_dogrular', 'musteriye_haber', 'musteriye_haber_tekrar', 'bitis_gecti',
]);
export const BakimFiyatKaynagiSemasi = z.enum(['onceki_yil', 'satir', 'elle', 'tarife', 'yok']);
export const OdemeTuruSemasi = z.enum(['bakim', 'hizmet', 'is', 'diger']);

const Kurus = z.int().positive();
const Adet = z.int().nonnegative();
const Para = z.string().regex(/^[A-Z]{3}$/);
export const OneriGirdisiSemasi = z.discriminatedUnion('eylem', [
  z.strictObject({
    eylem: z.literal('showcase_bakim_satiri'), kok: Gun, tutar: Kurus, dahilBitis: Gun.nullable().optional(), paraBirimi: Para.optional(),
  }),
  z.strictObject({ eylem: z.literal('showcase_erteleme'), bitis: Gun, gerekce: z.string().trim().min(3).max(500) }),
  // `dahilBitis` yalnız kökle birlikte: eski akışla ödenmiş dönemler kök atanırken işaretlenir.
  z.strictObject({
    eylem: z.literal('showcase_bakim_duzelt'), tutar: Kurus.optional(), kok: Gun.optional(), dahilBitis: Gun.optional(),
    paraBirimi: Para.optional(),
  }).refine((g) => (g.tutar !== undefined || g.kok !== undefined || g.paraBirimi !== undefined)
    && (g.dahilBitis === undefined || g.kok !== undefined)),
  z.strictObject({ eylem: z.literal('fiyat_onayi'), tutar: Kurus }),
  z.strictObject({ eylem: z.literal('showcase_bakim_alacagi'), tutar: Kurus }),
  z.strictObject({
    eylem: z.literal('showcase_odendi'), tarih: Gun, dekont: z.string().min(1).max(120).nullable(),
    /** Döviz alacağının TL tahsilatı; `kurE4` null: TCMB kuralı (ödeme gününden önceki son bülten). */
    tahsilat: z.strictObject({ tutarKurus: Kurus, kurE4: KurE4Semasi.nullable() }).optional(),
  }),
  z.strictObject({ eylem: z.literal('showcase_bol'), ilkKurus: Kurus }),
  ...FATURA_GIRDILERI,
  ...FIYAT_GIRDILERI,
]);

const Eylemler = { eylem: BakimEylemiSemasi, eylemler: z.array(BakimEylemiSemasi).min(1) };
/** Katalogdaki bakım tarifesi ve müşterinin backend bilgisi; `uyumlu`: tarife satırın para biriminde. */
export const BakimTarifeBilgisiSemasi = z.strictObject({
  paraBirimi: Para, backendsizKurus: Kurus, backendliKurus: Kurus,
  backend: BackendDurumuSemasi, backendKaynagi: BackendKaynagiSemasi, uyumlu: z.boolean(),
});
/** Birim TRY değilse ve kur bulunduysa TL karşılığı için; eski kartta yok. */
const Kur = { kur: KurBilgisiSemasi.optional() };
const Fiyat = {
  tutarKurus: Kurus.nullable(), paraBirimi: Para, fiyatKaynagi: BakimFiyatKaynagiSemasi, tarife: BakimTarifeBilgisiSemasi.optional(),
  ...Kur,
};
const Donem = { donemBaslangic: Gun, donemBitis: Gun };

export const YillikUcretIhlaliVerisiSemasi = z.strictObject({
  tur: z.literal('yillik_ucret_ihlali'), ...Eylemler,
  kod: z.enum([...BakimIhlalKoduSemasi.options, 'kok_eksik']),
  kokOnerisi: Gun.nullable(), odemeId: Kimlik.nullable(),
  donemBaslangic: Gun.nullable(), donemBitis: Gun.nullable(),
  /** Bakım satırının para birimi; satır yoksa ya da eski kartta yok. */
  paraBirimi: Para.nullable().optional(),
});
export const FiyatVerisiSemasi = z.strictObject({ tur: z.literal('fiyat'), ...Eylemler, ...Donem, ...Fiyat });
export const YenilemeTaslagiVerisiSemasi = z.strictObject({
  tur: z.literal('yenileme_taslagi'), ...Eylemler, ...Donem, ...Fiyat, gecikmis: z.boolean(), adim: BakimTakvimAdimiSemasi,
});
export const TahsilatVerisiSemasi = z.strictObject({
  tur: z.literal('tahsilat'), ...Eylemler, odemeId: Kimlik, ...Donem, tutarKurus: Kurus, paraBirimi: Para, vade: Gun, ...Kur,
});

export const BakimHizmetAdimiSemasi = z.strictObject({
  hizmetId: Kimlik, kalemTuru: BakimKalemTuruSemasi, adim: BakimTakvimAdimiSemasi.nullable(), donemBitis: Gun,
});
export const BakimDurumSonucuSemasi = z.strictObject({
  gizli: z.boolean(), sonTaramaGunu: Gun.nullable(), kacanGun: Adet, enAcilOneriId: Kurus.nullable(),
  kirpildi: z.literal(true).optional(),
  musteriler: z.array(z.strictObject({ musteriId: Kimlik, rozet: BakimRozetiSemasi })),
  hizmetler: z.array(BakimHizmetAdimiSemasi),
});

const ParaSatiri = { odemeId: Kimlik, tutarKurus: z.int().nonnegative().nullable(), paraBirimi: Para };
export const BakimSeritParamsSemasi = z.strictObject({ musteriId: Kimlik });
export const BakimSeritSonucuSemasi = z.strictObject({
  gizli: z.boolean(), baslangicAy: z.string().regex(/^\d{4}-\d{2}$/).nullable(), aylar: z.literal(12),
  bakim: z.strictObject({
    hizmetId: Kimlik, kokGun: Gun,
    donemler: z.array(z.strictObject({
      k: Kurus, baslangic: Gun, bitis: Gun, durum: z.enum(['dahil', 'gelecek', 'alacak_yok', 'acik', 'odendi', 'kismi']),
    })),
  }).nullable(),
  alacaklar: z.array(z.strictObject({
    ...ParaSatiri, hizmetId: Kimlik.nullable(), vade: Gun, durum: OdemeDurumuSemasi,
    donemBitis: Gun.nullable(), bolunenId: Kimlik.nullable(),
  })),
  bitisler: z.array(z.strictObject({ hizmetId: Kimlik, bitis: Gun })),
  odemeler: z.array(z.strictObject({ ...ParaSatiri, tarih: Gun })),
  adimlar: z.array(BakimHizmetAdimiSemasi),
  kirpildi: z.literal(true).optional(),
});
export const BakimTaraSonucuSemasi = z.strictObject({ taramaGunu: Gun, acilanAdet: Adet, kapananAdet: Adet });
const Bos = z.strictObject({});

export const BAKIM_SEMALARI = {
  'bakim.durum': { params: Bos, sonuc: BakimDurumSonucuSemasi },
  'bakim.serit': { params: BakimSeritParamsSemasi, sonuc: BakimSeritSonucuSemasi },
  'bakim.tara': { params: Bos, sonuc: BakimTaraSonucuSemasi },
} as const satisfies Record<BakimMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type OneriGirdisi = z.infer<typeof OneriGirdisiSemasi>;
export type BakimIhlalKodu = z.infer<typeof BakimIhlalKoduSemasi>;
export type BakimRozeti = z.infer<typeof BakimRozetiSemasi>;
export type YillikUcretIhlaliVerisi = z.infer<typeof YillikUcretIhlaliVerisiSemasi>;
export type FiyatVerisi = z.infer<typeof FiyatVerisiSemasi>;
export type YenilemeTaslagiVerisi = z.infer<typeof YenilemeTaslagiVerisiSemasi>;
export type TahsilatVerisi = z.infer<typeof TahsilatVerisiSemasi>;
export type BakimEylemi = z.infer<typeof BakimEylemiSemasi>;
export type BakimKalemTuru = z.infer<typeof BakimKalemTuruSemasi>;
export type BakimTakvimAdimi = z.infer<typeof BakimTakvimAdimiSemasi>;
export type BakimHizmetAdimi = z.infer<typeof BakimHizmetAdimiSemasi>;
export type BakimDurumSonucu = z.infer<typeof BakimDurumSonucuSemasi>;
export type BakimSeritParams = z.infer<typeof BakimSeritParamsSemasi>;
export type BakimSeritSonucu = z.infer<typeof BakimSeritSonucuSemasi>;
export type BakimTaraSonucu = z.infer<typeof BakimTaraSonucuSemasi>;
export type BakimFiyatKaynagi = z.infer<typeof BakimFiyatKaynagiSemasi>;
export type OdemeTuru = z.infer<typeof OdemeTuruSemasi>;
export type BakimTarifeBilgisi = z.infer<typeof BakimTarifeBilgisiSemasi>;

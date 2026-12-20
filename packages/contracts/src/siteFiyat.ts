// Yeni site bedeli (25 Kas): kalibrasyondaki panelsiz/panelli bant içinde öneri ve yerel karar kartı. Showcase'e
// yazım yok (teklif ucu yalnız ek iş kabul eder); ana teklif Showcase admin'den elle açılır. Model rakam görmez.
// Bu dosya oneri.ts'i ve rpc.ts'i içe aktarmaz (onlar buradan alır; döngü olmasın).
import { z } from 'zod';
import { FINANS_PARA_BIRIMLERI } from './finans.js';
import {
  EforBandiSemasi, FIYAT_KALEM_AZAMI, FiyatKalemiSemasi, KalemKoduSemasi, KarmasiklikSemasi, KdvOraniSemasi,
} from './fiyat.js';
import { MusteriKimligiSemasi as Kimlik } from './musteri.js';

export const SITE_ISI_METOTLARI = ['siteIsi.kartAc'] as const;
export type SiteIsiMetodu = (typeof SITE_ISI_METOTLARI)[number];

export const SiteBackendSemasi = z.enum(['var', 'yok']);
export type SiteBackend = z.infer<typeof SiteBackendSemasi>;

/** Site kararı bağı: rastgele `sk-<32 hex>` (yalnız yerel). */
export const SiteRefSemasi = z.string().regex(/^sk-[0-9a-f]{32}$/);

const Kurus = z.int().positive().max(Number.MAX_SAFE_INTEGER);
const Dakika = z.int().nonnegative();

export const SiteIsiKartAcParamsSemasi = z.strictObject({
  musteriId: Kimlik.nullable(),
  etiket: z.string().trim().min(1).max(200),
  backend: SiteBackendSemasi,
  kaynak: z.enum(['model', 'form']),
  kalemler: z.array(FiyatKalemiSemasi).max(FIYAT_KALEM_AZAMI),
});
export const SiteIsiKartAcSonucuSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('kart'), oneriId: z.int().positive() }),
  z.strictObject({ tur: z.literal('kalibrasyon_gerekli') }),
]);

/** bant_ortasi: kalem yok ya da efor çözülemedi; efor: bant içinde; taban/tavan: efor bandın dışında. */
export const SiteFiyatDayanagiSemasi = z.enum(['bant_ortasi', 'efor', 'bant_tabani', 'bant_tavani']);
export type SiteFiyatDayanagi = z.infer<typeof SiteFiyatDayanagiSemasi>;

export const SiteFiyatSatiriSemasi = z.strictObject({
  kalem: KalemKoduSemasi, adet: z.int().min(1), karmasiklik: KarmasiklikSemasi,
  /** Satırın efor bandı (girdiden ya da katalog hücresinden); çözülemezse null. */
  eforBandi: EforBandiSemasi.nullable(),
  eforKurus: Kurus.nullable(),
});

export const SiteFiyatVerisiSemasi = z.strictObject({
  tur: z.literal('site_fiyati'), eylem: z.literal('site_fiyat_onayi'),
  kararRef: SiteRefSemasi,
  etiket: z.string().max(200),
  backend: SiteBackendSemasi,
  katalogSurumu: z.int().min(1),
  paraBirimi: z.enum(FINANS_PARA_BIRIMLERI),
  bantAltKurus: Kurus, bantUstKurus: Kurus,
  onerilenKurus: Kurus,
  dayanak: SiteFiyatDayanagiSemasi,
  saatlikKurus: Kurus,
  /** Ham efor bedeli (Σ adet × bant ortası × saatlik); kalem yoksa ya da eksikse null. */
  eforKurus: Kurus.nullable(),
  eforAltDk: Dakika.nullable(), eforUstDk: Dakika.nullable(),
  satirlar: z.array(SiteFiyatSatiriSemasi).max(FIYAT_KALEM_AZAMI),
  /** Efor bandı çözülemeyen satırlar (istekteki sıra). */
  eksikEforSatirlari: z.array(z.int().nonnegative()).max(FIYAT_KALEM_AZAMI),
  kdvOraniBp: KdvOraniSemasi.nullable(),
});

export const SITE_ISI_SEMALARI = {
  'siteIsi.kartAc': { params: SiteIsiKartAcParamsSemasi, sonuc: SiteIsiKartAcSonucuSemasi },
} as const satisfies Record<SiteIsiMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type SiteIsiKartAcParams = z.infer<typeof SiteIsiKartAcParamsSemasi>;
export type SiteIsiKartAcSonucu = z.infer<typeof SiteIsiKartAcSonucuSemasi>;
export type SiteFiyatSatiri = z.infer<typeof SiteFiyatSatiriSemasi>;
export type SiteFiyatVerisi = z.infer<typeof SiteFiyatVerisiSemasi>;

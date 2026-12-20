// Haftalık değerlendirme: son 7 İstanbul gününün SQLite'tan derlenen özeti (model çağrısı yok).
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';

export const HAFTALIK_METOTLARI = ['ozet.haftalik'] as const;
export type HaftalikMetodu = (typeof HAFTALIK_METOTLARI)[number];

/** Rutin ve bayrak dizilerinin üst sınırı. */
export const HAFTALIK_LISTE_AZAMI = 100;

const Tam = z.int().nonnegative();
const Kimlik = z.string().min(1).max(200);

/** Proje döküm listesi üst sınırı. */
export const HAFTALIK_PROJE_AZAMI = 10;

export const HaftalikOzetParamsSemasi = z.strictObject({});

export const HaftalikRutinSemasi = z.strictObject({ rutinId: Kimlik, calisti: Tam, atlandi: Tam, bekliyor: Tam });
export const HaftalikBayrakSemasi = z.strictObject({ tur: z.literal('rutin_atlaniyor'), rutinId: Kimlik, adet: Tam });

/**
 * Proje başına koşu adedi, toplam koşu süresi (eşzamanlı koşular ayrı ayrı toplanır) ve süreyi oluşturan koşuların
 * maliyet/token toplamı. Maliyet/token alanları eski hostta yoktur; null yalnız "hiçbir koşuda ölçülemedi".
 */
export const HaftalikProjeSemasi = z.strictObject({
  projeId: Kimlik, kosu: Tam, sureMs: Tam,
  maliyetUsd: z.number().nonnegative().nullable().optional(),
  maliyetiBilinmeyenKosu: Tam.optional(),
  token: z.strictObject({ giris: Tam, cikis: Tam }).nullable().optional(),
  tokeniBilinmeyenKosu: Tam.optional(),
});

export const HaftalikOzetSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  baslangic: Tam,
  bitis: Tam,
  gorevler: z.strictObject({ biten: Tam, hata: Tam, iptal: Tam }),
  rutinler: z.array(HaftalikRutinSemasi).max(HAFTALIK_LISTE_AZAMI),
  artefakt: Tam,
  maliyetUsd: z.number().nonnegative().nullable(),
  maliyetiBilinmeyenKosu: Tam,
  // null yalnız "koşu var, hiçbirinin token kullanımı ölçülemedi".
  token: z.strictObject({ giris: Tam, cikis: Tam }).nullable(),
  tokeniBilinmeyenKosu: Tam,
  bayraklar: z.array(HaftalikBayrakSemasi).max(HAFTALIK_LISTE_AZAMI),
  // Eski host göndermez; en uzun toplam süreden en fazla 10 proje.
  projeler: z.array(HaftalikProjeSemasi).max(HAFTALIK_PROJE_AZAMI).optional(),
});
export const HAFTALIK_SEMALARI = {
  'ozet.haftalik': { params: HaftalikOzetParamsSemasi, sonuc: HaftalikOzetSonucuSemasi },
} as const satisfies Record<HaftalikMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type HaftalikRutin = z.infer<typeof HaftalikRutinSemasi>;
export type HaftalikProje = z.infer<typeof HaftalikProjeSemasi>;
export type HaftalikBayrak = z.infer<typeof HaftalikBayrakSemasi>;
export type HaftalikOzetSonucu = z.infer<typeof HaftalikOzetSonucuSemasi>;

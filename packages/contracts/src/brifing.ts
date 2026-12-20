// Günlük brifing: dünün İstanbul gün başından beri SQLite'tan sayılan özet (model çağrısı yok, yalnız sayı).
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';

export const BRIFING_METOTLARI = ['ozet.brifing'] as const;
export type BrifingMetodu = (typeof BRIFING_METOTLARI)[number];

const Tam = z.int().nonnegative();

export const BrifingParamsSemasi = z.strictObject({});

export const BrifingSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  baslangic: Tam,
  bitis: Tam,
  gorevler: z.strictObject({ biten: Tam, hata: Tam }),
  bekleyen: z.strictObject({ onay: Tam, plan: Tam, limit: Tam, telafi: Tam, ipucu: Tam }),
  kesilenKosu: Tam,
});

export const BRIFING_SEMALARI = {
  'ozet.brifing': { params: BrifingParamsSemasi, sonuc: BrifingSonucuSemasi },
} as const satisfies Record<BrifingMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type BrifingSonucu = z.infer<typeof BrifingSonucuSemasi>;

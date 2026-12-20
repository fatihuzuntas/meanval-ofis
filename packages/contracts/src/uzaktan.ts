import { z } from 'zod';

export const GorevUzaktanAdresParamsSemasi = z.strictObject({
  kosuId: z.string().min(1).max(128),
});
export type GorevUzaktanAdresParams = z.infer<typeof GorevUzaktanAdresParamsSemasi>;

export const GorevUzaktanAdresSonucuSemasi = z.strictObject({ url: z.string().nullable() });
export type GorevUzaktanAdresSonucu = z.infer<typeof GorevUzaktanAdresSonucuSemasi>;

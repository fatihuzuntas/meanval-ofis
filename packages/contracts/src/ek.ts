import { z } from 'zod';

export const EK_PARCA_BAYT = 512 * 1024;
export const EK_DOSYA_BAYT = 8 * 1024 * 1024;
export const EK_ADET_SINIRI = 6;
const PARCA_SINIRI = EK_DOSYA_BAYT;

export const EkKimligiSemasi = z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
export const EkKimlikleriSemasi = z.array(EkKimligiSemasi).max(EK_ADET_SINIRI)
  .refine(ids => new Set(ids).size === ids.length);

export const EkYukleParamsSemasi = z.strictObject({
  ekId: EkKimligiSemasi,
  sira: z.int().nonnegative().lt(PARCA_SINIRI),
  toplam: z.int().positive().max(PARCA_SINIRI),
  b64: z.base64().min(4).max(4 * Math.ceil(EK_PARCA_BAYT / 3)),
}).refine(p => p.sira < p.toplam);
export type EkYukleParams = z.infer<typeof EkYukleParamsSemasi>;

export const EkYukleSonucuSemasi = z.strictObject({
  ekId: EkKimligiSemasi,
  sonrakiSira: z.int().positive().max(PARCA_SINIRI),
  tamamlandi: z.boolean(),
});
export type EkYukleSonucu = z.infer<typeof EkYukleSonucuSemasi>;

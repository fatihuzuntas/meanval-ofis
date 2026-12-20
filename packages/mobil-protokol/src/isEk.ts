import { z } from 'zod';
import { B64URL_DESENI, b64Uzunlugu } from './b64.js';
import { Kimlik22Semasi, OfisIdSemasi } from './kimlik.js';

/** Masaüstü `EK_ADET_SINIRI` ile aynı. */
export const EK_TEL_ADET = 6;
export const EK_TEL_PARCA_BAYT = 196_608;
export const EK_TEL_PARCA_EN_COK = 8;
export const EK_TEL_DOSYA_BAYT = EK_TEL_PARCA_BAYT * EK_TEL_PARCA_EN_COK;

export const IsEkYukuSemasi = z.strictObject({
  tur: z.literal('is.ek'),
  islemId: Kimlik22Semasi,
  ekId: Kimlik22Semasi,
  sira: z.int().min(0).max(EK_TEL_PARCA_EN_COK - 1),
  toplam: z.int().min(1).max(EK_TEL_PARCA_EN_COK),
  veri: z.string().min(4).max(b64Uzunlugu(EK_TEL_PARCA_BAYT)).regex(B64URL_DESENI),
}).refine((y) => y.sira < y.toplam);

export const IsEkleriSemasi = z.array(Kimlik22Semasi).min(1).max(EK_TEL_ADET)
  .refine((ekler) => new Set(ekler).size === ekler.length);

export const IsGonderYukuSemasi = z.strictObject({
  tur: z.literal('is.gonder'),
  islemId: Kimlik22Semasi,
  metin: z.string().trim().min(1).max(20000),
  projeId: OfisIdSemasi.optional(),
  calisanId: OfisIdSemasi.optional(),
  kaynak: z.enum(['elle', 'soru']),
  ekler: IsEkleriSemasi.optional(),
  kisiselKonu: z.string().trim().min(1).max(120).optional(),
});

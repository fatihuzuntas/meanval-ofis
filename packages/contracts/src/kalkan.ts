import { z } from 'zod';
import { GitPushKartiSemasi } from './git.js';

const Kimlik = z.string().min(1).max(200);
const Satir = z.string().trim().min(1).max(2000).refine(
  metin => [...metin].every(harf => harf.charCodeAt(0) >= 32 && harf.charCodeAt(0) !== 127),
);
const Neden = z.string().trim().min(1).max(500);
const Taban = { neden: Neden };

export const EylemOnerisiSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ ...Taban, tur: z.literal('git.push'), hedef: Satir.refine(hedef => hedef.length <= 402) }),
  z.strictObject({ ...Taban, tur: z.literal('komut'), komut: Satir }),
  z.strictObject({ ...Taban, tur: z.literal('deploy'), hedef: Satir }),
  z.strictObject({ ...Taban, tur: z.literal('bilgi') }),
]);
export type EylemOnerisi = z.infer<typeof EylemOnerisiSemasi>;

export const EylemKartiYukuSemasi = z.strictObject({
  oneri: EylemOnerisiSemasi,
  push: GitPushKartiSemasi.optional(),
  bilesik: z.boolean(),
});
export type EylemKartiYuku = z.infer<typeof EylemKartiYukuSemasi>;

export const OnayCozParamsSemasi = z.strictObject({ onayId: Kimlik, izin: z.boolean() });
export const OnayCozSonucuSemasi = z.strictObject({ onayId: Kimlik, durum: z.enum(['izin', 'ret', 'expired']) });
export const EylemParamsSemasi = z.strictObject({ eylemId: Kimlik });
export const EylemSonucuSemasi = z.strictObject({
  eylemId: Kimlik,
  durum: z.enum(['yurutuldu', 'reddedildi', 'hata']),
  cikti: z.string().max(8000).optional(),
  panelUrl: z.url().optional(),
});
export type EylemSonucu = z.infer<typeof EylemSonucuSemasi>;

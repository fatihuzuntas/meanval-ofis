import { z } from 'zod';
import { MacDilimSemasi } from './bildirim.js';

/** İlaç hatırlatması askıda: kod yerinde, çalışma anı ve arayüz kapalı (ilaçlar Google Tasks'ta). */
export const ILAC_ACIK: boolean = false;

const Kimlik = z.uuid();
const Zaman = z.int().nonnegative();
const SaglikSinifi = z.literal('saglik');
export const HatirlatmaKanaliSemasi = z.enum(['mac', 'telegram']);
export const HatirlatmaEylemiSemasi = z.enum(['aldim', 'ertele', 'atla']);
export const HatirlatmaDurumuSemasi = z.enum(['planlandi', 'bildirildi', 'ertelendi', 'alindi', 'atlandi', 'kacirildi']);
const Kanallar = z.array(HatirlatmaKanaliSemasi).min(1).max(2).refine(k => new Set(k).size === k.length);
export const HatirlatmaZamanlamasiSemasi = z.strictObject({
  saat: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  kanallar: Kanallar.optional(),
});

export const HatirlatmaSaglikSemasi = z.strictObject({
  ad: z.string().trim().min(1).max(120),
  doz: z.string().max(300).optional(),
  not: z.string().max(1000).optional(),
});
export const HatirlatmaKaydetParamsSemasi = z.strictObject({
  id: Kimlik.optional(),
  dilim: MacDilimSemasi,
  zamanlama: HatirlatmaZamanlamasiSemasi,
  saglik: HatirlatmaSaglikSemasi,
  etkin: z.boolean().default(true),
});
export const HatirlatmaSilParamsSemasi = z.strictObject({ id: Kimlik });
export const HatirlatmaYanitlaParamsSemasi = z.strictObject({
  id: Kimlik, revizyon: z.int().positive(), eylem: HatirlatmaEylemiSemasi,
});
export const HatirlatmaDeneParamsSemasi = z.strictObject({ kanallar: Kanallar.optional() });

const SaglikAlani = <T extends z.ZodType>(deger: T) => z.strictObject({ sinif: SaglikSinifi, deger });
const SaglikGorunumu = z.strictObject({ ad: z.string(), doz: z.string().optional(), not: z.string().optional() });
const Plan = z.strictObject({
  sinif: SaglikSinifi, id: Kimlik, dilim: MacDilimSemasi, etkin: z.boolean(), olusturuldu: Zaman,
  saglik: SaglikAlani(SaglikGorunumu), zamanlama: SaglikAlani(HatirlatmaZamanlamasiSemasi.nullable()),
});
const Hatirlatma = z.strictObject({
  sinif: SaglikSinifi, id: Kimlik, planId: Kimlik, dilim: MacDilimSemasi, zaman: Zaman,
  ...SaglikGorunumu.shape, durum: HatirlatmaDurumuSemasi, revizyon: z.int().positive(),
  eylemler: z.array(HatirlatmaEylemiSemasi), ertelemeSayisi: z.int().nonnegative(),
  islemAni: Zaman.nullable(), islemKanali: z.enum(['mac', 'telegram', 'panel']).nullable(),
  uyanistaIslendi: z.boolean(), mac: z.enum(['bekliyor', 'gosterildi', 'suresi_doldu']).optional(),
});
const Kanal = z.strictObject({
  sinif: SaglikSinifi, kanal: HatirlatmaKanaliSemasi, dogrulandi: z.boolean(),
});
export const HatirlatmaListeSonucuSemasi = z.strictObject({ planlar: z.array(Plan), hatirlatmalar: z.array(Hatirlatma) });
export const HatirlatmaYazimSonucuSemasi = z.strictObject({ sinif: SaglikSinifi, id: Kimlik });
export const HatirlatmaYanitlaSonucuSemasi = z.strictObject({
  sinif: SaglikSinifi, id: Kimlik, durum: HatirlatmaDurumuSemasi, revizyon: z.int().positive(), uygulandi: z.boolean(),
});
export const HatirlatmaDeneSonucuSemasi = z.strictObject({
  denemeler: z.array(z.strictObject({ sinif: SaglikSinifi, kanal: HatirlatmaKanaliSemasi, id: Kimlik })),
  kanallar: z.array(Kanal),
});
export const KisiselOzetSonucuSemasi = z.strictObject({
  ilac: z.strictObject({
    sinif: SaglikSinifi, bekleyen: z.int().nonnegative(), kacirilan: z.int().nonnegative(),
    kanallar: z.array(Kanal),
  }).optional(),
});

export type HatirlatmaKanali = z.infer<typeof HatirlatmaKanaliSemasi>;
export type HatirlatmaEylemi = z.infer<typeof HatirlatmaEylemiSemasi>;
export type HatirlatmaDurumu = z.infer<typeof HatirlatmaDurumuSemasi>;
export type HatirlatmaZamanlamasi = z.infer<typeof HatirlatmaZamanlamasiSemasi>;
export type HatirlatmaDeneParams = z.infer<typeof HatirlatmaDeneParamsSemasi>;
export type HatirlatmaKaydetParams = z.infer<typeof HatirlatmaKaydetParamsSemasi>;
export type HatirlatmaYanitlaParams = z.infer<typeof HatirlatmaYanitlaParamsSemasi>;
export type HatirlatmaListeSonucu = z.infer<typeof HatirlatmaListeSonucuSemasi>;
export type HatirlatmaYanitlaSonucu = z.infer<typeof HatirlatmaYanitlaSonucuSemasi>;

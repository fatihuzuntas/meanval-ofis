import { z } from 'zod';
import { FinansTarihSemasi, ParaBirimiSemasi } from './finans.js';
import { SinifliAlanSemasi } from './sunum.js';

export const KfinansVeriSemasi = z.strictObject({
  yon: z.enum(['gelir', 'gider']), tutarKurus: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  paraBirimi: ParaBirimiSemasi, odeyenKurum: z.string().min(1).max(160).nullable(),
  kategori: z.string().min(1).max(200), karsiTaraf: z.string().max(200).nullable(),
  not: z.string().max(2000).nullable(), billId: z.uuid().nullable(),
});
export const KfinansKaydetSemasi = KfinansVeriSemasi.extend({ id: z.uuid().optional(), tarih: FinansTarihSemasi });
export const KfinansDonemSemasi = z.strictObject({ baslangic: FinansTarihSemasi, bitis: FinansTarihSemasi })
  .refine(x => x.baslangic <= x.bitis);
export const KfinansIdSemasi = z.strictObject({ id: z.uuid() });
export const KfinansSonucSemasi = SinifliAlanSemasi.extend({ sinif: z.literal('finans') });

// Yerel rapor (öneri 2): ay, para birimi ve kategori dökümü; sağlayıcıya gitmez.
export const KfinansAySemasi = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const KfinansRaporIstekSemasi = z.strictObject({ ay: KfinansAySemasi });
const KurusSemasi = z.int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const KfinansKategoriRaporuSemasi = z.strictObject({
  kategori: z.string().min(1).max(200), yon: z.enum(['gelir', 'gider']),
  tutarKurus: KurusSemasi, adet: z.int().nonnegative(), oncekiKurus: KurusSemasi,
});
export const KfinansParaRaporuSemasi = z.strictObject({
  paraBirimi: ParaBirimiSemasi, gelir: KurusSemasi, gider: KurusSemasi,
  oncekiGelir: KurusSemasi, oncekiGider: KurusSemasi, kategoriler: z.array(KfinansKategoriRaporuSemasi),
});
export const KfinansRaporSemasi = z.strictObject({
  ay: KfinansAySemasi, oncekiAy: KfinansAySemasi, satirSayisi: z.int().nonnegative(),
  paraBirimleri: z.array(KfinansParaRaporuSemasi),
});
export type KfinansVeri = z.infer<typeof KfinansVeriSemasi>;
export type KfinansKaydet = z.infer<typeof KfinansKaydetSemasi>;
export type KfinansDonem = z.infer<typeof KfinansDonemSemasi>;
export type KfinansRapor = z.infer<typeof KfinansRaporSemasi>;
export type KfinansParaRaporu = z.infer<typeof KfinansParaRaporuSemasi>;
export type KfinansKategoriRaporu = z.infer<typeof KfinansKategoriRaporuSemasi>;

// Eksikler işlem kartları: açık alacak silme (`odeme_silme` → `POST ledger/payments/{id}/delete`) ve teklif
// düzeltme (`teklif_duzeltme` → `POST ledger/proposals/{id}`), proje taksidi (`proje_taksidi`) ve ödeme
// kapatma (`odeme_odendi`). Kart onaylanınca tek Showcase yazımı olur.
// Bu dosya oneri.ts'i ve rpc.ts'i içe aktarmaz (onlar buradan alır; döngü olmasın).
import { z } from 'zod';
import { FinansTarihSemasi, ParaBirimiSemasi } from './finans.js';
import { MusteriKimligiSemasi as Kimlik, TeklifDurumuSemasi } from './musteri.js';

export const MUSTERI_ISLEM_METOTLARI = ['musteri.eksikIslemAc'] as const;
export type MusteriIslemMetodu = (typeof MUSTERI_ISLEM_METOTLARI)[number];

/** Showcase `reason`: kırpılmış 3–500 karakter. */
export const OdemeSilmeSebebiSemasi = z.string().trim().min(3).max(500);
/** Showcase teklif tutar üst sınırı (LEDGER_TUTAR_UST × 100). */
const TEKLIF_TUTAR_UST_KURUS = 10_000_000_000_000;

/** Showcase `set` karşılığı: toplamKurus→total_minor, paraBirimi→currency, gecerlilik→valid_until, durum→status. */
export const TeklifDuzeltmeSetiSemasi = z.strictObject({
  toplamKurus: z.int().min(1).max(TEKLIF_TUTAR_UST_KURUS).optional(),
  paraBirimi: ParaBirimiSemasi.optional(),
  gecerlilik: FinansTarihSemasi.nullable().optional(),
  durum: TeklifDurumuSemasi.optional(),
}).refine((s) => Object.values(s).some((d) => d !== undefined), { message: 'En az bir alan' });

/** Proje taksidi: anahtar Showcase taksit satırının idempotent kimliği. */
export const ProjeTaksitiSemasi = z.strictObject({
  anahtar: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  tutarKurus: z.int().min(1).max(TEKLIF_TUTAR_UST_KURUS),
  vade: FinansTarihSemasi,
  aciklama: z.string().max(500).nullable(),
});
/** Ödeme dekontu (banka referansı ya da kısa not). */
export const OdemeDekontuSemasi = z.string().trim().min(1).max(200);

const OdemeSilmeAlanlari = { odemeId: Kimlik, sebep: OdemeSilmeSebebiSemasi };
const TeklifDuzeltmeAlanlari = { teklifId: Kimlik, set: TeklifDuzeltmeSetiSemasi };
const ProjeTaksidiAlanlari = {
  teklifId: Kimlik,
  toplamKurus: z.int().min(1).max(TEKLIF_TUTAR_UST_KURUS),
  taksitler: z.array(ProjeTaksitiSemasi).min(1).max(36),
};
const OdemeOdendiAlanlari = { odemeId: Kimlik, tarih: FinansTarihSemasi, dekont: OdemeDekontuSemasi.nullable() };

/** Taksit toplamı teklif toplamına eşit, anahtarlar tekil. */
function taksitleriDenetle(
  v: { toplamKurus: number; taksitler: ReadonlyArray<{ anahtar: string; tutarKurus: number }> },
  ctx: z.RefinementCtx,
): void {
  const toplam = v.taksitler.reduce((t, k) => t + k.tutarKurus, 0);
  if (toplam !== v.toplamKurus) ctx.addIssue({ code: 'custom', path: ['taksitler'], message: 'Taksit toplamı teklif toplamına eşit olmalı' });
  const gorulen = new Set<string>();
  for (const [i, k] of v.taksitler.entries()) {
    if (gorulen.has(k.anahtar)) ctx.addIssue({ code: 'custom', path: ['taksitler', i, 'anahtar'], message: 'Yinelenen taksit anahtarı' });
    gorulen.add(k.anahtar);
  }
}

export const MusteriEksikIslemAcParamsSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('odeme_silme'), ...OdemeSilmeAlanlari }),
  z.strictObject({ tur: z.literal('teklif_duzeltme'), ...TeklifDuzeltmeAlanlari }),
  z.strictObject({ tur: z.literal('proje_taksidi'), ...ProjeTaksidiAlanlari }).superRefine(taksitleriDenetle),
  z.strictObject({ tur: z.literal('odeme_odendi'), ...OdemeOdendiAlanlari }),
]);
export const MusteriEksikIslemAcSonucuSemasi = z.strictObject({ oneriId: z.int().positive() });

const Revizyon = z.int().nonnegative();
/** Kart açılışındaki yansıma anlığı: önizleme yansıma bundan farklıysa `onizleme_bayat` döner. Eski kartlarda yok. */
export const OdemeSilmeAcilisiSemasi = z.strictObject({ revizyon: Revizyon, aciklama: z.string().max(500) });
export const TeklifDuzeltmeAcilisiSemasi = z.strictObject({
  revizyon: Revizyon,
  baslik: z.string().max(500),
  durum: z.string().max(40),
  toplamKurus: z.int().nullable(),
  paraBirimi: z.string().max(8),
  gecerlilik: z.string().max(10).nullable(),
});
export const ProjeTaksidiAcilisiSemasi = z.strictObject({
  revizyon: Revizyon,
  baslik: z.string().max(500),
  toplamKurus: z.int().nullable(),
  paraBirimi: z.string().max(8),
});
export const OdemeOdendiAcilisiSemasi = z.strictObject({
  revizyon: Revizyon,
  aciklama: z.string().max(500),
  tutarKurus: z.int().nullable(),
  paraBirimi: z.string().max(8),
});

/** Onay kutusu kart verileri (`OneriVerisiSemasi` üyeleri). */
export const OdemeSilmeVerisiSemasi = z.strictObject({
  tur: z.literal('odeme_silme'),
  eylem: z.literal('showcase_odeme_silme'),
  ...OdemeSilmeAlanlari,
  acilis: OdemeSilmeAcilisiSemasi.optional(),
});
export const TeklifDuzeltmeVerisiSemasi = z.strictObject({
  tur: z.literal('teklif_duzeltme'),
  eylem: z.literal('showcase_teklif_duzeltme'),
  ...TeklifDuzeltmeAlanlari,
  acilis: TeklifDuzeltmeAcilisiSemasi.optional(),
});
export const ProjeTaksidiVerisiSemasi = z.strictObject({
  tur: z.literal('proje_taksidi'),
  eylem: z.literal('showcase_proje_taksidi'),
  ...ProjeTaksidiAlanlari,
  acilis: ProjeTaksidiAcilisiSemasi.optional(),
}).superRefine(taksitleriDenetle);
export const OdemeOdendiVerisiSemasi = z.strictObject({
  tur: z.literal('odeme_odendi'),
  eylem: z.literal('showcase_odeme_odendi'),
  ...OdemeOdendiAlanlari,
  acilis: OdemeOdendiAcilisiSemasi.optional(),
});

export const MUSTERI_ISLEM_SEMALARI = {
  'musteri.eksikIslemAc': { params: MusteriEksikIslemAcParamsSemasi, sonuc: MusteriEksikIslemAcSonucuSemasi },
} as const satisfies Record<MusteriIslemMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type TeklifDuzeltmeSeti = z.infer<typeof TeklifDuzeltmeSetiSemasi>;
export type OdemeSilmeAcilisi = z.infer<typeof OdemeSilmeAcilisiSemasi>;
export type TeklifDuzeltmeAcilisi = z.infer<typeof TeklifDuzeltmeAcilisiSemasi>;
export type ProjeTaksiti = z.infer<typeof ProjeTaksitiSemasi>;
export type ProjeTaksidiAcilisi = z.infer<typeof ProjeTaksidiAcilisiSemasi>;
export type OdemeOdendiAcilisi = z.infer<typeof OdemeOdendiAcilisiSemasi>;
export type MusteriEksikIslemAcParams = z.infer<typeof MusteriEksikIslemAcParamsSemasi>;
export type MusteriEksikIslemAcSonucu = z.infer<typeof MusteriEksikIslemAcSonucuSemasi>;
export type OdemeSilmeVerisi = z.infer<typeof OdemeSilmeVerisiSemasi>;
export type TeklifDuzeltmeVerisi = z.infer<typeof TeklifDuzeltmeVerisiSemasi>;
export type ProjeTaksidiVerisi = z.infer<typeof ProjeTaksidiVerisiSemasi>;
export type OdemeOdendiVerisi = z.infer<typeof OdemeOdendiVerisiSemasi>;

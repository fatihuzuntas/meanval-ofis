// `ofis-finans` araç girdileri (zod 4). MCP'ye ham şekil (`sekil`) gider; işleyici tam şemayla (`sema`) yeniden
// ayrıştırır, çünkü SDK şekli doğrulasa da üst düzey denetimler (taksit toplamı, eksik kartı içeriği) şekilde yok.
import {
  FaturaKuyrukParamsSemasi, FinansTarihSemasi, MusteriEksikKartAcParamsSemasi, MusteriKimligiSemasi as Kimlik,
  OdemeDekontuSemasi, OdemeSilmeSebebiSemasi, OneriGirdisiSemasi, OneriKimligiSemasi, OneriTuruSemasi, TeklifDuzeltmeSetiSemasi,
} from '@ofis/contracts';
import { z } from 'zod';

/** Showcase teklif tutar üst sınırı (kuruş); `musteriIslem.ts` ile aynı. */
const TUTAR_UST_KURUS = 10_000_000_000_000;
const Kurus = z.int().min(1).max(TUTAR_UST_KURUS);
/** Fatura muafiyet gerekçesi: Showcase 3–500 kod noktası ister. */
const Gerekce = z.string().trim().min(3).max(500).refine((s) => [...s].length >= 3);
export const TAKSIT_AZAMI = 36;

const bos = {} satisfies z.ZodRawShape;

export const SEKILLER = {
  musteri_liste: { kapsam: z.enum(['etkin', 'tumu']).optional() },
  musteri_detay: { musteriId: Kimlik },
  finans_dokumu: bos,
  eksikler: bos,
  bakim_durumu: { musteriId: Kimlik.optional() },
  fatura_kuyrugu: FaturaKuyrukParamsSemasi.shape,
  kartlar: {
    tur: OneriTuruSemasi.optional(),
    kapsam: z.enum(['acik', 'kapali']).optional(),
    musteriId: Kimlik.optional(),
  },
  esitle: bos,
  tahsilat_tarihi_oner: { musteriId: Kimlik, alan: z.string().trim().min(3).max(253).optional() },
  kurallar: bos,
  kayit_duzelt: MusteriEksikKartAcParamsSemasi.shape,
  teklif_duzelt: { musteriId: Kimlik, teklifId: Kimlik, set: TeklifDuzeltmeSetiSemasi },
  bakim_karti_uygula: { musteriId: Kimlik, oneriId: OneriKimligiSemasi, girdi: OneriGirdisiSemasi.optional() },
  fatura_gerekmez: { musteriId: Kimlik, odemeId: Kimlik, gerekce: Gerekce },
  odendi: { musteriId: Kimlik, odemeId: Kimlik, tarih: FinansTarihSemasi, dekont: OdemeDekontuSemasi.nullable().optional() },
  proje_tahsilati: {
    musteriId: Kimlik,
    baslik: z.string().trim().min(1).max(300),
    toplamKurus: Kurus,
    teklifId: Kimlik.optional(),
    /** Aynı işin yeniden çağrısını tanıyan anahtar; verilmezse girdiden türetilir. */
    islemAnahtari: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/).optional(),
    faturali: z.boolean().optional(),
    taksitler: z.array(z.strictObject({
      tutarKurus: Kurus,
      vade: FinansTarihSemasi,
      odendi: z.strictObject({ tarih: FinansTarihSemasi, dekont: OdemeDekontuSemasi.nullable().optional() }).optional(),
    })).min(1).max(TAKSIT_AZAMI),
  },
  odeme_sil: { musteriId: Kimlik, odemeId: Kimlik, sebep: OdemeSilmeSebebiSemasi },
  fatura_toplu_gerekmez: { oneriId: OneriKimligiSemasi, kalemOzeti: z.string().regex(/^[A-Za-z0-9_-]{22}$/), gerekce: Gerekce },
} as const satisfies Record<string, z.ZodRawShape>;

export type AracAdi = keyof typeof SEKILLER;
export const ARAC_ADLARI: ReadonlySet<string> = new Set(Object.keys(SEKILLER));

/** Tam şemalar: şeklin katı nesnesi + üst düzey denetimler. */
export const SEMALAR = {
  ...Object.fromEntries(Object.entries(SEKILLER).map(([ad, sekil]) => [ad, z.strictObject(sekil)])) as {
    [A in AracAdi]: z.ZodObject<(typeof SEKILLER)[A], z.core.$strict>
  },
  kayit_duzelt: MusteriEksikKartAcParamsSemasi,
  proje_tahsilati: z.strictObject(SEKILLER.proje_tahsilati).superRefine((v, ctx) => {
    const toplam = v.taksitler.reduce((t, k) => t + k.tutarKurus, 0);
    if (toplam !== v.toplamKurus) ctx.addIssue({ code: 'custom', path: ['taksitler'], message: 'Taksit toplamı toplamKurus\'a eşit olmalı' });
  }),
};

export type AracGirdisi<A extends AracAdi> = z.infer<(typeof SEMALAR)[A]>;
export type ProjeTahsilatiGirdisi = AracGirdisi<'proje_tahsilati'>;

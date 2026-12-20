import { z } from 'zod';
import { KurumSemasi, ProjeSemasi } from './ofisYaml.js';

const Kimlik = z.string().max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const Oturum = { oturumId: Kimlik };
const Surum = {
  ...Oturum, revizyon: z.int().min(1).max(1_000_000),
  hash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
};
const Onay = { ...Surum, onayId: z.uuid() };

export const IntakeDurumParamsSemasi = z.union([
  z.strictObject(Oturum), z.strictObject({ bekleyen: z.literal(true) }),
]);
export const IntakeOnayHazirlaParamsSemasi = z.strictObject({
  ...Oturum, kurumId: Kimlik,
  niyet: z.enum(['teklif_hazirla', 'is_kabul']),
  yayin: z.boolean().default(false),
  musteri: z.discriminatedUnion('tur', [
    z.strictObject({ tur: z.literal('mevcut'), id: z.uuid() }),
    z.strictObject({ tur: z.literal('yeni'), slug: z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) }),
  ]),
});
export const IntakeM1aKaydetParamsSemasi = z.strictObject(Onay);
export const IntakeOnayReddetParamsSemasi = IntakeM1aKaydetParamsSemasi;
export const IntakeIkinciIsParamsSemasi = z.strictObject({
  ...Onay, karar: z.enum(['append_proposal_payments', 'vazgec']),
});
export const IntakeKurulumDeneParamsSemasi = z.strictObject(Oturum);

export const IntakeKayitAsamasiSemasi = z.enum([
  'taslak', 'onizleme', 'onay_bekliyor', 'kaydediliyor', 'kaydedildi', 'hata',
]);
export const IntakeKayitDurumuSemasi = z.strictObject({
  ...Oturum, revizyon: Surum.revizyon, asama: IntakeKayitAsamasiSemasi,
  tekrar: z.boolean(),
  kurulum: z.enum(['yok', 'proje_kurulumu_bekliyor', 'hazir']),
  hata: z.strictObject({
    kod: z.string(), httpDurum: z.int().optional(), istekId: z.uuid().optional(),
    tekrarSonraSn: z.int().positive().optional(),
    onerilenMusteriId: z.uuid().optional(), mevcutProjeDetayId: z.uuid().optional(),
  }).optional(),
  makbuz: z.strictObject({
    id: z.uuid(), musteriId: z.uuid(), teklifId: z.uuid(), projeDetayId: z.uuid().nullable(),
    odemeIdleri: z.array(z.uuid()), hizmetIdleri: z.array(z.uuid()),
  }).optional(),
  projeId: Kimlik.optional(),
  ikinciIs: z.tuple([z.literal('append_proposal_payments'), z.literal('vazgec')]).optional(),
  kart: z.strictObject({
    hash: Surum.hash, onayId: Onay.onayId,
    etkiler: z.array(z.enum(['db.canli', 'yayin'])),
    niyet: z.enum(['teklif_hazirla', 'is_kabul', 'append_proposal_payments']),
    teklif: z.json().optional(),
    proje: z.strictObject({ id: Kimlik, veri: ProjeSemasi }).optional(),
  }).optional(),
});

const IntakeBekleyenOturumSemasi = IntakeKayitDurumuSemasi.pick({ oturumId: true, tekrar: true, kurulum: true });
/** Onaya gelmemiş yarım taslak: son düzenleme zamanı, eksik alan sayısı; etiket yalnız kayıt modu kapalıyken. */
export const IntakeYarimTaslakSemasi = z.strictObject({
  oturumId: Kimlik, guncellendi: z.int().nonnegative(), eksikSayisi: z.int().nonnegative(),
  asama: z.enum(['taslak', 'onizleme', 'hata']), etiket: z.string().min(1).max(120).optional(),
});
export const IntakeBekleyenOturumlarSemasi = z.strictObject({
  oturumlar: z.array(IntakeBekleyenOturumSemasi),
  /** Yalnız okuma toleransı (8646964..e8e98cb host'ları gönderir); yeni host `intake.taslaklar` ile verir. */
  taslaklar: z.array(IntakeYarimTaslakSemasi).max(20).optional(),
});
export const IntakeDurumSonucuSemasi = z.union([IntakeKayitDurumuSemasi, IntakeBekleyenOturumlarSemasi]);
export type IntakeBekleyenOturum = z.infer<typeof IntakeBekleyenOturumSemasi>;
export type IntakeYarimTaslak = z.infer<typeof IntakeYarimTaslakSemasi>;

export const ProjeKurumAtaParamsSemasi = z.strictObject({ projeId: Kimlik, kurumId: Kimlik });
/** `null` → `projeler.<id>.canli.coolify` silinir. Sonuç `KurumYazimSonucuSemasi`. */
export const ProjeCoolifyAtaParamsSemasi = z.strictObject({ projeId: Kimlik, panelId: Kimlik.nullable() });
const Esleme = z.strictObject({ projeId: Kimlik, kartId: z.uuid(), kurumId: Kimlik });
export const KurumEslemeOnaylaParamsSemasi = z.strictObject({
  eslemeler: z.array(Esleme).min(1).max(100),
  yeniKurum: z.strictObject({ id: Kimlik, kurum: KurumSemasi }).optional(),
});
export const KurumYazimSonucuSemasi = z.strictObject({ adet: z.int().positive() });
export const KurumEslemeKartlariSonucuSemasi = z.array(z.strictObject({
  kartId: z.uuid(), projeId: Kimlik, yol: z.string().optional(), repoId: z.string().optional(),
  onerilenKurumId: Kimlik, secenekler: z.tuple([z.literal('meanval'), z.literal('diger')]),
}));

export type IntakeOnayHazirlaParams = z.infer<typeof IntakeOnayHazirlaParamsSemasi>;
export type IntakeM1aKaydetParams = z.infer<typeof IntakeM1aKaydetParamsSemasi>;
export type IntakeIkinciIsParams = z.infer<typeof IntakeIkinciIsParamsSemasi>;
export type IntakeKayitAsamasi = z.infer<typeof IntakeKayitAsamasiSemasi>;
export type IntakeKayitDurumu = z.infer<typeof IntakeKayitDurumuSemasi>;
export type KurumEslemeOnaylaParams = z.infer<typeof KurumEslemeOnaylaParamsSemasi>;
export type ProjeKurumAtaParams = z.infer<typeof ProjeKurumAtaParamsSemasi>;
export type ProjeCoolifyAtaParams = z.infer<typeof ProjeCoolifyAtaParamsSemasi>;

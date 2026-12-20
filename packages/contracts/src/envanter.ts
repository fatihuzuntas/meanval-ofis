// GitHub envanteri, katkı modeli ve senkron sözleşmeleri (plan §22, §25.1, v4 §26.3, S8).
import { z } from 'zod';

export const REPO_ROLLERI = ['owner', 'org_member', 'collaborator', 'contributor'] as const;
export const RepoRolSemasi = z.enum(REPO_ROLLERI);
export type RepoRolu = z.infer<typeof RepoRolSemasi>;

export const RepoSahipTuruSemasi = z.enum(['User', 'Organization', 'Unknown']);
export type RepoSahipTuru = z.infer<typeof RepoSahipTuruSemasi>;

export const RepoYetkiSemasi = z.enum(['ADMIN', 'MAINTAIN', 'WRITE', 'TRIAGE', 'READ']);
export type RepoYetki = z.infer<typeof RepoYetkiSemasi>;

export const RepoKlonDurumuSemasi = z.enum(['remote', 'cloning', 'local', 'error']);
export type RepoKlonDurumu = z.infer<typeof RepoKlonDurumuSemasi>;

export const EnvanterDurumuSemasi = z.enum(['aktif', 'gecici', 'beklemede', 'arsiv', 'haric']);
export type EnvanterDurumu = z.infer<typeof EnvanterDurumuSemasi>;

export const DurumKaynagiSemasi = z.enum(['yaml', 'override', 'suggested']);
export type DurumKaynagi = z.infer<typeof DurumKaynagiSemasi>;

export const KapsamDurumuSemasi = z.enum(['complete', 'partial', 'reconcile_needed', 'unverified']);
export type KapsamDurumu = z.infer<typeof KapsamDurumuSemasi>;

export const KurumEslemeKaynagiSemasi = z.enum(['yaml', 'override', 'oneri', 'atanmamis']);
export type KurumEslemeKaynagi = z.infer<typeof KurumEslemeKaynagiSemasi>;

export const KatkiTuruSemasi = z.enum(['commit', 'pr']);
export type KatkiTuru = z.infer<typeof KatkiTuruSemasi>;

export const KatkiTamlikSemasi = z.enum(['complete', 'partial', 'restricted_private', 'window_limited']);
export type KatkiTamlik = z.infer<typeof KatkiTamlikSemasi>;

export const SenkronDurumuSemasi = z.enum(['running', 'complete', 'partial', 'error']);
export type SenkronDurumu = z.infer<typeof SenkronDurumuSemasi>;

export const SenkronHataKoduSemasi = z.enum([
  'kota',
  'izin',
  'sso',
  'ag',
  'kimlik',
  'gecersiz_yanit',
  'bilinmeyen',
]);
export type SenkronHataKodu = z.infer<typeof SenkronHataKoduSemasi>;

export const ATANMAMIS_KURUM_ROZETI = 'Atanmamış';
export const EKSIK_SENKRON_ETIKETI = 'eksik senkron';

const Kimlik = z.string().min(1).max(200);
const KisaMetin = z.string().min(1).max(300);

export const KatkiKaydiSemasi = z.strictObject({
  id: Kimlik,
  repoId: Kimlik,
  actor: Kimlik,
  kind: KatkiTuruSemasi,
  count: z.int().nonnegative(),
  mergedCount: z.int().nonnegative().nullable(),
  windowStart: z.string().min(10).max(64),
  windowEnd: z.string().min(10).max(64),
  source: Kimlik,
  completeness: KatkiTamlikSemasi,
  observedAt: z.int().nonnegative(),
  etiket: KisaMetin,
});
export type KatkiKaydi = z.infer<typeof KatkiKaydiSemasi>;

export const RepoRozetleriSemasi = z.strictObject({
  sahiplik: KisaMetin,
  rolEtiketi: KisaMetin,
  kendiSahibiMi: z.boolean(),
  yerlesim: z.enum(['yerel', 'uzak']),
  kurumEtiketi: KisaMetin,
  katkiEtiketi: KisaMetin.nullable(),
  erisimDogrulanamadi: z.boolean(),
});
export type RepoRozetleri = z.infer<typeof RepoRozetleriSemasi>;

export const RepoKartiSemasi = z.strictObject({
  id: Kimlik,
  nodeId: Kimlik.nullable(),
  fullName: KisaMetin,
  normalizedFullName: KisaMetin,
  owner: Kimlik,
  ownerType: RepoSahipTuruSemasi,
  roles: z.array(RepoRolSemasi),
  viewerPermission: RepoYetkiSemasi.nullable(),
  isFork: z.boolean(),
  parentRepo: KisaMetin.nullable(),
  isArchived: z.boolean(),
  isPrivate: z.boolean(),
  language: z.string().max(100).nullable(),
  pushedAt: z.string().max(64).nullable(),
  localPath: z.string().max(1000).nullable(),
  projeId: Kimlik.nullable(),
  cloneState: RepoKlonDurumuSemasi,
  suggestedState: EnvanterDurumuSemasi,
  effectiveState: EnvanterDurumuSemasi,
  stateSource: DurumKaynagiSemasi,
  kurumId: Kimlik.nullable(),
  kurumKaynagi: KurumEslemeKaynagiSemasi,
  observedAt: z.int().nonnegative(),
  coverage: KapsamDurumuSemasi,
  accessUnverified: z.boolean(),
  aliases: z.array(KisaMetin),
  sourceScopes: z.array(KisaMetin),
  katkilar: z.array(KatkiKaydiSemasi),
  rozetler: RepoRozetleriSemasi,
});
export type RepoKarti = z.infer<typeof RepoKartiSemasi>;

export const AffiliationSayilariSemasi = z.strictObject({
  owner: z.int().nonnegative(),
  orgMember: z.int().nonnegative(),
  collaborator: z.int().nonnegative(),
  contributor: z.int().nonnegative(),
});
export type AffiliationSayilari = z.infer<typeof AffiliationSayilariSemasi>;

export const KapsamFarkiSemasi = z.strictObject({
  hamToplam: z.int().nonnegative(),
  tekilToplam: z.int().nonnegative(),
  nonForkToplam: z.int().nonnegative(),
  forkToplam: z.int().nonnegative(),
  ortusmeSayisi: z.int().nonnegative(),
  fark: z.int(),
  aciklama: z.string().max(500),
});
export type KapsamFarki = z.infer<typeof KapsamFarkiSemasi>;

export const SenkronHatasiSemasi = z.strictObject({
  kapsam: KisaMetin,
  kod: SenkronHataKoduSemasi,
  httpDurum: z.int().positive().nullable(),
  mesaj: z.string().min(1).max(500),
  zamanMs: z.int().nonnegative(),
});
export type SenkronHatasi = z.infer<typeof SenkronHatasiSemasi>;

export const HizSiniriSemasi = z.strictObject({
  kalan: z.int().nonnegative().nullable(),
  sifirlamaMs: z.int().nonnegative().nullable(),
});
export type HizSiniri = z.infer<typeof HizSiniriSemasi>;

export const SenkronSayilariSemasi = z.strictObject({
  toplamTekil: z.int().nonnegative(),
  nonFork: z.int().nonnegative(),
  fork: z.int().nonnegative(),
  arsivliGithub: z.int().nonnegative(),
  yerel: z.int().nonnegative(),
  uzak: z.int().nonnegative(),
  dogrulanamayan: z.int().nonnegative(),
  yeniAdlandirma: z.int().nonnegative(),
  yinelenme: z.int().nonnegative(),
  affiliation: AffiliationSayilariSemasi,
});
export type SenkronSayilari = z.infer<typeof SenkronSayilariSemasi>;

export const SenkronOzetiSemasi = z.strictObject({
  id: Kimlik,
  kapsam: KisaMetin,
  durum: SenkronDurumuSemasi,
  baslangicMs: z.int().nonnegative(),
  bitisMs: z.int().nonnegative().nullable(),
  eksikSenkron: z.boolean(),
  eksikSenkronEtiketi: KisaMetin.nullable(),
  sayilar: SenkronSayilariSemasi,
  kapsamFarki: KapsamFarkiSemasi,
  kisitliOrgler: z.array(Kimlik),
  bosOrgler: z.array(Kimlik),
  hizSiniri: HizSiniriSemasi.nullable(),
  hatalar: z.array(SenkronHatasiSemasi),
  sonBasariliMs: z.int().nonnegative().nullable(),
});
export type SenkronOzeti = z.infer<typeof SenkronOzetiSemasi>;

// --- RPC params ve sonuç şemaları (`envanter.senkron`, `envanter.liste`) ---

export const EnvanterSenkronParamsSemasi = z
  .strictObject({
    elle: z.boolean().optional(),
    katkilariDahilEt: z.boolean().optional(),
  })
  .nullable()
  .optional();
export type EnvanterSenkronParams = z.infer<typeof EnvanterSenkronParamsSemasi>;

export const EnvanterSenkronSonucuSemasi = z.strictObject({
  senkron: SenkronOzetiSemasi,
  toplamKayit: z.int().nonnegative(),
});
export type EnvanterSenkronSonucu = z.infer<typeof EnvanterSenkronSonucuSemasi>;

export const EnvanterListeParamsSemasi = z
  .strictObject({
    sahip: Kimlik.optional(),
    rol: RepoRolSemasi.optional(),
    yerlesim: z.enum(['tumu', 'yerel', 'uzak']).optional(),
    kurumId: Kimlik.optional(),
    atanmamis: z.boolean().optional(),
    durum: EnvanterDurumuSemasi.optional(),
    forkDahil: z.boolean().optional(),
    yalnizKatkili: z.boolean().optional(),
    arama: z.string().min(1).max(200).optional(),
  })
  .nullable()
  .optional();
export type EnvanterListeParams = z.infer<typeof EnvanterListeParamsSemasi>;

export const EnvanterListeSonucuSemasi = z.strictObject({
  ogeler: z.array(RepoKartiSemasi),
  toplamSayi: z.int().nonnegative(),
  sonSenkron: SenkronOzetiSemasi.nullable(),
  eksikSenkron: z.boolean(),
  eksikSenkronEtiketi: KisaMetin.nullable(),
  kapsamFarki: KapsamFarkiSemasi,
});
export type EnvanterListeSonucu = z.infer<typeof EnvanterListeSonucuSemasi>;

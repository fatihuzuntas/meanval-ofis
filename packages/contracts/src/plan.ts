// Genel müdür (router) planı ve zincir sözleşmesi (plan §11.1-§11.2, §16 M6, §23.3).
// `RouterPlani = {ozet, adimlar:[{birim,gorev,proje?,yetenek,profilId}]}`; 1-4 bağımlı adım, paralel yok.
// `profilId` adımın etkin sağlayıcı profilidir ve birimin (çalışanın) sağlayıcısıyla eşleşmek zorundadır.
import { z } from 'zod';
import { EkKimlikleriSemasi } from './ek.js';
import { GorevDurumuSemasi, KosuKayitDurumuSemasi } from './gorev.js';
import { YetenekSaglayiciSemasi } from './yetenek.js';

export const ROUTER_EN_COK_ADIM = 4;
/** Adım n'in raporu n+1'e en çok bu kadar karakterle girer (§11.2). */
export const ONCEKI_RAPOR_SINIRI = 4000;

const Kimlik = z.string().min(1).max(200);
/** kosu.ts SaglayiciIdSemasi ile aynı küme (rpc → kosu → olaylar → rpc döngüsünden kaçınmak için yerel). */
const SaglayiciIdSemasi = z.enum(['claude', 'codex', 'agy', 'demo']);
const OfisKimligi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200);
const YetenekKimligi = z.string().regex(/^[a-z0-9_]{1,64}$/);

export const RouterAdimiSemasi = z.strictObject({
  /** Çalışan kimliği (rol çalışanı ya da proje sorumlusu). */
  birim: OfisKimligi,
  gorev: z.string().trim().min(1).max(4000),
  proje: OfisKimligi.optional(),
  yetenek: YetenekKimligi,
  profilId: YetenekSaglayiciSemasi,
});
export type RouterAdimi = z.infer<typeof RouterAdimiSemasi>;

export const RouterPlaniSemasi = z.strictObject({
  ozet: z.string().trim().min(1).max(500),
  adimlar: z.array(RouterAdimiSemasi).min(1).max(ROUTER_EN_COK_ADIM),
});
export type RouterPlani = z.infer<typeof RouterPlaniSemasi>;

export const PlanHazirOlayiSemasi = z.strictObject({
  type: z.literal('plan.hazir'),
  ts: z.number(),
  gorevId: Kimlik,
  hedefCalisanId: Kimlik.optional(),
  adimlar: z.array(z.object({ calisanId: Kimlik })).min(1).max(ROUTER_EN_COK_ADIM).optional(),
}).refine(o => o.hedefCalisanId !== undefined || o.adimlar !== undefined);
export type PlanHazirOlayi = z.infer<typeof PlanHazirOlayiSemasi>;

// --- RPC ---

/**
 * `calisanId` (Kime) verilirse router çağrılmaz; `yetenek` verilirse yetenek rotasıyla 0 token
 * yönlendirilir; ikisi de yoksa araçsız Haiku planı.
 */
export const GmPlanlaParamsSemasi = z.strictObject({
  prompt: z.string().trim().min(1).max(20_000),
  ekler: EkKimlikleriSemasi.optional(),
  calisanId: OfisKimligi.optional(),
  projeId: OfisKimligi.optional(),
  yetenek: YetenekKimligi.optional(),
  /** ofisDur / günlük tavan üstünde "yine de çalıştır" tıklaması (yalnız Kime ve açık yetenekte). */
  yineDeCalistir: z.boolean().optional(),
});
export type GmPlanlaParams = z.infer<typeof GmPlanlaParamsSemasi>;

export const GmPlanOnaylaParamsSemasi = z.strictObject({ gorevId: Kimlik, onay: z.boolean() });
export type GmPlanOnaylaParams = z.infer<typeof GmPlanOnaylaParamsSemasi>;

export const GmKaynagiSemasi = z.enum(['kime', 'yetenek', 'router']);
export type GmKaynagi = z.infer<typeof GmKaynagiSemasi>;

export const GmAdimOzetiSemasi = z.strictObject({
  idx: z.int().nonnegative(),
  calisanId: Kimlik,
  projeId: Kimlik.nullable(),
  saglayici: SaglayiciIdSemasi,
  yetenek: YetenekKimligi.nullable(),
  kosuId: Kimlik.nullable(),
  /** Kuyrukta bekliyorsa 1'den başlayan sıra numarası (§16 M6 kabul 4); başladıysa/yoksa null. */
  sira: z.int().positive().nullable(),
  durum: z.union([KosuKayitDurumuSemasi, z.literal('bekliyor')]),
});
export type GmAdimOzeti = z.infer<typeof GmAdimOzetiSemasi>;

/** Kullanıcıya açılma nedeni (plan geçersiz ya da router çalışamadı). */
export const GmKullaniciNedeniSemasi = z.enum(['gecersiz_plan', 'router_hata', 'birim_yok', 'yetenek_yok']);
export const GmKapaliNedeniSemasi = z.enum(['hesap_yok', 'limitli', 'ofis_dur', 'gunluk_tavan', 'saglayici_yok']);

export const GmSonucuSemasi = z.discriminatedUnion('tur', [
  z.strictObject({
    tur: z.literal('gorev'),
    gorevId: Kimlik,
    kaynak: GmKaynagiSemasi,
    durum: GorevDurumuSemasi,
    /** Router plan özeti (model metni; kayıt modunda sunum gerekir). */
    ozet: z.string().max(500).nullable(),
    adimlar: z.array(GmAdimOzetiSemasi).max(ROUTER_EN_COK_ADIM),
    routerCagrisi: z.int().nonnegative(),
  }),
  z.strictObject({
    tur: z.literal('kullanici'),
    neden: GmKullaniciNedeniSemasi,
    /** Host'un sabit cümleleri (model metni içermez). */
    hatalar: z.array(z.string().max(300)).max(20),
    routerCagrisi: z.int().nonnegative(),
  }),
  z.strictObject({
    tur: z.literal('gm_kapali'),
    neden: GmKapaliNedeniSemasi,
    /** GM kapalıyken yalnız Kime/açık yetenek; sağlayıcı değişimi tıklamayla. */
    routerCagrisi: z.literal(0),
  }),
  z.strictObject({
    tur: z.literal('desteklenmiyor'),
    yetenek: YetenekKimligi,
    gerekce: z.string().max(300),
    elleDevam: z.string().max(300).nullable(),
    routerCagrisi: z.literal(0),
  }),
]);
export type GmSonucu = z.infer<typeof GmSonucuSemasi>;

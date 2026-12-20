// Proje defteri: otomatik satırlar (durum, görev, eylem, İş Kabul, ilk commit) + elle kilometre taşları.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import { GOREV_DURUMLARI } from './gorev.js';
import { ProjeDurumuSemasi, SaglayiciSemasi } from './ofisYaml.js';
import { ProjeGecisKaynagiSemasi } from './yasam.js';

export const DEFTER_METOTLARI = ['defter.liste', 'defter.kaydet', 'defter.sil'] as const;
export type DefterMetodu = (typeof DEFTER_METOTLARI)[number];

export const DEFTER_HATA_KODLARI = ['kayit_modu', 'proje_yok', 'bulunamadi', 'revizyon_degisti', 'panel_yok'] as const;
export type DefterHataKodu = (typeof DEFTER_HATA_KODLARI)[number];

export const DEFTER_BASLIK_UZUNLUGU = 200;
export const DEFTER_METIN_UZUNLUGU = 2000;
export const DEFTER_LISTE_VARSAYILAN = 100;
export const DEFTER_LISTE_AZAMI = 500;
export const DEFTER_SORGU_UZUNLUGU = 200;

const Kimlik = z.string().min(1).max(200);
const Zaman = z.int().nonnegative();
const Gun = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Kisa = z.string().trim().min(1).max(DEFTER_BASLIK_UZUNLUGU);
const Metin = z.string().max(DEFTER_METIN_UZUNLUGU);

export const DefterElleTuruSemasi = z.enum([
  'baslangic', 'musteri_gorusmesi', 'domain', 'odeme', 'sunucu', 'arayuz_oturumu', 'not',
]);
export const DefterArayuzuSemasi = z.enum(['claude-desktop', 'claude-cli', 'codex', 'agy', 'claude-web']);
/** Görevin geldiği yer: Meanval Cep (`mobil_is`), rutin ya da masaüstü. */
export const GorevArayuzuSemasi = z.enum(['masaustu', 'cep', 'rutin']);
export const SunucuAsamasiSemasi = z.enum(['planlandi', 'yayinda']);

/** Elle girdi; `tur` tabloya `kind`, geri kalanı `data_json`'a yazılır. */
export const DefterElleGirdiSemasi = z.discriminatedUnion('tur', [
  z.strictObject({ tur: z.literal('baslangic'), aciklama: Metin.optional() }),
  z.strictObject({ tur: z.literal('musteri_gorusmesi'), kisi: Kisa.optional(), aciklama: Metin.optional() }),
  z.strictObject({ tur: z.literal('domain'), alanAdi: Kisa, bitis: Gun.optional() }),
  z.strictObject({
    tur: z.literal('odeme'), tutar: z.number().nonnegative().optional(),
    paraBirimi: z.string().regex(/^[A-Z]{3}$/).optional(), aciklama: Metin.optional(),
  }),
  /** `panelId` → `ortamlar.coolify[].id`. */
  z.strictObject({ tur: z.literal('sunucu'), panelId: Kimlik, asama: SunucuAsamasiSemasi }),
  z.strictObject({
    tur: z.literal('arayuz_oturumu'), saglayici: SaglayiciSemasi, hesapId: Kimlik.optional(),
    arayuz: DefterArayuzuSemasi, konu: Kisa,
  }),
  z.strictObject({ tur: z.literal('not'), metin: Metin }),
]);

const DurumIcerigi = z.strictObject({
  tur: z.literal('durum'), onceki: ProjeDurumuSemasi.nullable(), durum: ProjeDurumuSemasi, kaynak: ProjeGecisKaynagiSemasi,
});
/** Görev başına tek satır; sağlayıcı/hesap/model/oturum son koşudan, süre/maliyet/token tüm koşulardan. */
const GorevIcerigi = z.strictObject({
  tur: z.literal('gorev'),
  gorevId: Kimlik,
  durum: z.enum(GOREV_DURUMLARI),
  arayuz: GorevArayuzuSemasi,
  /** Görev `is` dışı hassasiyetteyse başlık (prompt parçası) gönderilmez. */
  gizli: z.boolean(),
  saglayici: z.string().max(40).nullable(),
  hesapId: z.string().max(200).nullable(),
  hesapEtiket: z.string().max(200).nullable(),
  model: z.string().max(200).nullable(),
  oturumId: z.string().max(200).nullable(),
  sureMs: Zaman.nullable(),
  maliyetUsd: z.number().nonnegative().nullable(),
  tokenGirdi: Zaman.nullable(),
  tokenCikti: Zaman.nullable(),
  kosuSayisi: Zaman,
});
const EylemIcerigi = z.strictObject({ tur: z.literal('eylem'), eylem: z.enum(['git.push', 'deploy']), gorevId: Kimlik });
const IntakeIcerigi = z.strictObject({ tur: z.literal('intake'), oturumId: Kimlik });
const GitIlkIcerigi = z.strictObject({ tur: z.literal('git_ilk') });

export const DefterIcerigiSemasi = z.discriminatedUnion('tur', [
  DurumIcerigi, GorevIcerigi, EylemIcerigi, IntakeIcerigi, GitIlkIcerigi,
  ...DefterElleGirdiSemasi.options,
]);

export const DefterSatiriSemasi = z.strictObject({
  /** Elle: uuid; otomatik: `oto:<tür>:<kaynak kimlik>` (kararlı). */
  id: Kimlik,
  kaynak: z.enum(['otomatik', 'elle']),
  zaman: Zaman,
  baslik: z.string().max(DEFTER_BASLIK_UZUNLUGU).nullable(),
  /** Yalnız elle satırda. */
  revizyon: z.int().positive().nullable(),
  icerik: DefterIcerigiSemasi,
});

export const DefterPaneliSemasi = z.strictObject({ panelId: Kimlik, uygulama: z.string().max(200).nullable() });

export const DefterListeParamsSemasi = z.strictObject({
  projeId: Kimlik,
  /** Hariç üst sınır (ms); sayfalama için önceki yanıtın `sonraki` değeri. */
  once: Zaman.optional(),
  /** `once` ile birlikte: aynı milisaniyedeki satırlarda yalnız bu kimlikten küçükler gelir (önceki yanıtın `sonrakiId`'si). */
  oncekiId: Kimlik.optional(),
  /** Boşluklu sözcüklerin tümü (Türkçe/aksansız) başlık ve içerik alanlarında aranır; sayfalamadan önce uygulanır. */
  sorgu: z.string().trim().max(DEFTER_SORGU_UZUNLUGU).optional(),
  limit: z.int().min(1).max(DEFTER_LISTE_AZAMI).optional(),
});
export const DefterListeSonucuSemasi = z.strictObject({
  /** Kayıt modunda true: satır, panel ve sayfa imleci boş döner. */
  gizli: z.boolean(),
  satirlar: z.array(DefterSatiriSemasi),
  /** Güncel Coolify paneli (`projeler.<id>.canli.coolify`). */
  panel: DefterPaneliSemasi.nullable(),
  sonraki: Zaman.nullable(),
  /** `sonraki` ile birlikte gönderilen `(zaman,id)` imlecinin kimlik yarısı. */
  sonrakiId: Kimlik.nullable().optional(),
});

export const DefterKaydetParamsSemasi = z.strictObject({
  id: z.uuid().optional(),
  /** Güncellemede zorunlu: eski revizyonla yazma `revizyon_degisti` ile reddedilir. */
  revizyon: z.int().positive().optional(),
  projeId: Kimlik,
  zaman: Zaman,
  baslik: Kisa,
  girdi: DefterElleGirdiSemasi,
}).refine((p) => p.id === undefined || p.revizyon !== undefined, { message: 'Güncellemede revizyon gerekir', path: ['revizyon'] });
export const DefterKaydetSonucuSemasi = z.strictObject({ id: z.uuid(), revizyon: z.int().positive() });

export const DefterSilParamsSemasi = z.strictObject({ id: z.uuid(), revizyon: z.int().positive().optional() });
export const DefterSilSonucuSemasi = z.strictObject({ id: z.uuid(), silindi: z.boolean() });

export const DEFTER_SEMALARI = {
  'defter.liste': { params: DefterListeParamsSemasi, sonuc: DefterListeSonucuSemasi },
  'defter.kaydet': { params: DefterKaydetParamsSemasi, sonuc: DefterKaydetSonucuSemasi },
  'defter.sil': { params: DefterSilParamsSemasi, sonuc: DefterSilSonucuSemasi },
} as const satisfies Record<DefterMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type DefterElleTuru = z.infer<typeof DefterElleTuruSemasi>;
export type DefterElleGirdi = z.infer<typeof DefterElleGirdiSemasi>;
export type DefterArayuzu = z.infer<typeof DefterArayuzuSemasi>;
export type GorevArayuzu = z.infer<typeof GorevArayuzuSemasi>;
export type DefterIcerigi = z.infer<typeof DefterIcerigiSemasi>;
export type DefterSatiri = z.infer<typeof DefterSatiriSemasi>;
export type DefterPaneli = z.infer<typeof DefterPaneliSemasi>;
export type DefterListeParams = z.infer<typeof DefterListeParamsSemasi>;
export type DefterListeSonucu = z.infer<typeof DefterListeSonucuSemasi>;
export type DefterKaydetParams = z.infer<typeof DefterKaydetParamsSemasi>;
export type DefterKaydetSonucu = z.infer<typeof DefterKaydetSonucuSemasi>;
export type DefterSilParams = z.infer<typeof DefterSilParamsSemasi>;
export type DefterSilSonucu = z.infer<typeof DefterSilSonucuSemasi>;

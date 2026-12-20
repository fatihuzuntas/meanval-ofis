// Görev/koşu yaşam döngüsü sözleşmesi (plan §10.3, §11.1, §11.3, §9.1-§9.3): doğrudan görev (Kime),
// iptal/devam, harici koşu, hesap ataması ve kota göstergesi. Görev olayları yalnız kimlik + durum taşır.
import { z } from 'zod';
import { EkKimlikleriSemasi } from './ek.js';
import { KAYNAK_HATA_KODLARI } from './kaynak.js';
import { TerminalHedefSemasi } from './terminal.js';

const Kimlik = z.string().min(1).max(200);
const OfisKimligi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200);

export const GOREV_DURUMLARI = ['planlaniyor', 'plan_bekliyor', 'suruyor', 'bitti', 'hata', 'iptal'] as const;
export const GorevDurumuSemasi = z.enum(GOREV_DURUMLARI);
export type GorevDurumu = z.infer<typeof GorevDurumuSemasi>;

/** `run.status` (plan §10.3). `onay_bekliyor` ve `limit_bekliyor` yuva tutmaz (§11.3). */
export const KOSU_KAYIT_DURUMLARI = [
  'kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor',
  'bitti', 'hata', 'interrupted', 'iptal', 'external',
] as const;
export const KosuKayitDurumuSemasi = z.enum(KOSU_KAYIT_DURUMLARI);
export type KosuKayitDurumu = z.infer<typeof KosuKayitDurumuSemasi>;

/** Koşunun neden bittiği (olay ve raporda; `run.status`'tan ince). */
export const KosuNedeniSemasi = z.enum([
  'tamam', 'hata', 'iptal', 'zamanAsimi', 'tavanAsildi', 'limitli', 'interrupted', 'denemeBitti',
]);
export type KosuNedeni = z.infer<typeof KosuNedeniSemasi>;

/** Orkestrasyon RPC'lerinin özel hata kodları (UI bunlara göre kart/düğme gösterir). */
export const CodexKosuAyariSemasi = z.strictObject({
  hostCommit: z.boolean().default(true),
});

export const GOREV_HATA_KODLARI = {
  /** Claude haftalık kullanımı `ofisDur` üstünde: `yineDeCalistir: true` ile yeniden gönderilir. */
  ofisDur: 'ofis_dur',
  /** Ofis günlük Claude tavanı (API eşdeğeri tahmini) aşıldı: `yineDeCalistir` ister. */
  gunlukTavan: 'gunluk_tavan',
  configYok: 'config_yok',
  calisanYok: 'calisan_yok',
  projeGerekli: 'proje_gerekli',
  projeYok: 'proje_yok',
  projeKlasoruYok: 'proje_klasoru_yok',
  saglayiciYok: 'saglayici_yok',
  modelYok: 'model_yok',
  yetenekHazirDegil: 'yetenek_hazir_degil',
  gorevYok: 'gorev_yok',
  kosuYok: 'kosu_yok',
  devamEdilemez: 'devam_edilemez',
  hesapYok: 'hesap_yok',
  yamlYazilamadi: 'yaml_yazilamadi',
  mesajDesteklenmiyor: 'mesaj_desteklenmiyor',
  kosuAktifDegil: 'kosu_aktif_degil',
  /** Koşu başlıyor ya da yumuşak kesme sürüyor: müdahale birazdan yeniden denenir. */
  kosuMesgul: 'kosu_mesgul',
  /** Disk kritik düzeyde dolu (< 5 GiB): yeni koşu başlatılmaz. */
  diskDolu: KAYNAK_HATA_KODLARI.diskDolu,
} as const;

/** Claude Agent SDK `EffortLevel`; Codex ve agy kendi üst sınırına kırpar. */
export const EffortSemasi = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type Effort = z.infer<typeof EffortSemasi>;

/** Sağlayıcının seçilebilir modeli (Claude `supportedModels()`); hesap yoklamasında gelir. */
export const ModelSecenegiSemasi = z.object({
  deger: z.string().min(1).max(128),
  ad: z.string().max(128),
  aciklama: z.string().max(500).optional(),
  effortlar: z.array(EffortSemasi).optional(),
});
export type ModelSecenegi = z.infer<typeof ModelSecenegiSemasi>;
/** Yoklamada saklanan model listesi üst sınırı. */
export const MODEL_LISTESI_AZAMI = 32;

// --- RPC parametreleri ve sonuçları ---

export const GorevHassasiyetiSemasi = z.enum(['is', 'ozel', 'finans']);
export type GorevHassasiyeti = z.infer<typeof GorevHassasiyetiSemasi>;

const GorevModeli = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/);

/** Kime: yeteneğe göre doğrudan seçilmiş çalışan (GM router M6'da; burada yok). */
export const GorevOlusturParamsSemasi = z.strictObject({
  calisanId: OfisKimligi,
  prompt: z.string().trim().min(1).max(20_000),
  ekler: EkKimlikleriSemasi.optional(),
  sensitivity: GorevHassasiyetiSemasi.optional(),
  /** Rol çalışanında zorunlu (projeler listesi varsa); proje çalışanında kendi projesi. */
  projeId: OfisKimligi.optional(),
  /** Composer'dan elle model yükseltme (hesap değişmez); `[1m]` gibi SDK model değerleri dahil. */
  model: GorevModeli.optional(),
  /** Düşünme derinliği; yoksa çalışanın `ofis.yaml` varsayılanı, o da yoksa modelin kendi varsayılanı. */
  effort: EffortSemasi.optional(),
  /** Açık yetenek seçimi (plan §23); verilirse yalnız "hazır" yetenek başlatır. */
  yetenek: z.string().regex(/^[a-z0-9_]{1,64}$/).optional(),
  /** ofisDur / günlük tavan üstünde "yine de çalıştır" tıklaması. */
  yineDeCalistir: z.boolean().optional(),
});
export type GorevOlusturParams = z.infer<typeof GorevOlusturParamsSemasi>;

export const GorevOlusturSonucuSemasi = z.strictObject({
  gorevId: Kimlik,
  kosuId: Kimlik,
  durum: KosuKayitDurumuSemasi,
});
export type GorevOlusturSonucu = z.infer<typeof GorevOlusturSonucuSemasi>;

export const GorevIptalParamsSemasi = z.strictObject({ gorevId: Kimlik });
export type GorevIptalParams = z.infer<typeof GorevIptalParamsSemasi>;
export const GorevIptalSonucuSemasi = z.strictObject({ iptal: z.boolean(), durum: GorevDurumuSemasi });
export type GorevIptalSonucu = z.infer<typeof GorevIptalSonucuSemasi>;

/** "Kaldığı yerden": hata/iptal/kesinti sonrası adımı yeni koşu olarak kuyruğa alır (§11.2). */
export const GorevDevamEtParamsSemasi = z.strictObject({ gorevId: Kimlik, yineDeCalistir: z.boolean().optional() });
export type GorevDevamEtParams = z.infer<typeof GorevDevamEtParamsSemasi>;

/** Bitmiş göreve yanıt: son koşunun oturumu kullanıcının mesajıyla sürdürülür (ajan soru sorup bittiyse). */
export const GOREV_YANIT_SINIRI = 8000;
export const GorevYanitlaParamsSemasi = z.strictObject({
  gorevId: Kimlik,
  mesaj: z.string().trim().min(1).max(GOREV_YANIT_SINIRI),
  yineDeCalistir: z.boolean().optional(),
  /** Yanıta eklenen görseller (`ek.yukle` kimlikleri); görevi `ozel` yapar. */
  ekler: EkKimlikleriSemasi.optional(),
  model: GorevModeli.optional(),
  effort: EffortSemasi.optional(),
});
export type GorevYanitlaParams = z.infer<typeof GorevYanitlaParamsSemasi>;

/** Süren görevi yönlendirir: mümkünse canlı oturumda yumuşak kesme, değilse yeni koşu. */
export const GorevYonlendirParamsSemasi = z.strictObject({
  gorevId: Kimlik,
  kosuId: Kimlik.optional(),
  mesaj: z.string().trim().min(1).max(GOREV_YANIT_SINIRI),
  yineDeCalistir: z.boolean().optional(),
  model: GorevModeli.optional(),
  effort: EffortSemasi.optional(),
});
export type GorevYonlendirParams = z.infer<typeof GorevYonlendirParamsSemasi>;

export const GorevYonlendirSonucuSemasi = z.strictObject({
  gorevId: Kimlik,
  kosuId: Kimlik,
  oncekiKosuId: Kimlik.nullable(),
  durum: KosuKayitDurumuSemasi,
  yol: z.enum(['canli', 'yeni_kosu']),
});
export type GorevYonlendirSonucu = z.infer<typeof GorevYonlendirSonucuSemasi>;

/** Süren koşuya akış girdisi üzerinden ara mesaj iletir (bayat reddi için `kosuId` zorunlu). */
export const GorevMesajParamsSemasi = z.strictObject({
  gorevId: Kimlik,
  kosuId: Kimlik,
  mesaj: z.string().trim().min(1).max(GOREV_YANIT_SINIRI),
});
export type GorevMesajParams = z.infer<typeof GorevMesajParamsSemasi>;

export const GorevMesajSonucuSemasi = z.strictObject({
  gorevId: Kimlik,
  kosuId: Kimlik,
  iletildi: z.literal(true),
});
export type GorevMesajSonucu = z.infer<typeof GorevMesajSonucuSemasi>;

/** Kesilen koşuyu aynı hesap/sağlayıcı/profille oturum kimliğinden sürdürür (§3.2 madde 6). */
export const KosuDevamParamsSemasi = z.strictObject({ kosuId: Kimlik, yineDeCalistir: z.boolean().optional() });
export type KosuDevamParams = z.infer<typeof KosuDevamParamsSemasi>;

export const KosuBaslatmaSonucuSemasi = z.strictObject({
  gorevId: Kimlik,
  kosuId: Kimlik,
  oncekiKosuId: Kimlik.nullable(),
  durum: KosuKayitDurumuSemasi,
});
export type KosuBaslatmaSonucu = z.infer<typeof KosuBaslatmaSonucuSemasi>;

/** Kesilen koşuyu kullanıcıya bırakır: durum `external`, `kosular/<runId>/resume.command` yazılır. */
export const KosuHariciYapParamsSemasi = z.strictObject({ kosuId: Kimlik });
export type KosuHariciYapParams = z.infer<typeof KosuHariciYapParamsSemasi>;
export const KosuHariciYapSonucuSemasi = z.strictObject({
  kosuId: Kimlik,
  durum: z.literal('external'),
  /** Terminalde açılacak komut dosyası; ikili ya da oturum bilinmiyorsa null. */
  komutDosyasi: z.string().nullable(),
  /** Gömülü terminalde `terminal.surdur` ile açılabilecek Claude oturumu; koşullar sağlanmazsa yok. */
  terminal: z.strictObject({ sessionId: z.uuid(), hedef: TerminalHedefSemasi, hesapId: Kimlik }).optional(),
});
export type KosuHariciYapSonucu = z.infer<typeof KosuHariciYapSonucuSemasi>;

/** Kalıcı ve elle hesap ataması (§9.2): limit tetiklemez, koşan işi taşımaz. */
export const CalisanHesapAtaParamsSemasi = z.strictObject({ calisanId: OfisKimligi, hesapId: OfisKimligi });
export type CalisanHesapAtaParams = z.infer<typeof CalisanHesapAtaParamsSemasi>;
export const CalisanHesapAtaSonucuSemasi = z.strictObject({
  calisanId: Kimlik,
  hesapId: Kimlik,
  saglayici: z.enum(['claude', 'codex', 'agy']),
});
export type CalisanHesapAtaSonucu = z.infer<typeof CalisanHesapAtaSonucuSemasi>;

// --- Kota göstergesi (§9.3) ---

export const HesapSagligiSemasi = z.enum(['hazir', 'limitli', 'oturumYok', 'kurulumYok', 'bilinmiyor']);
export type HesapSagligi = z.infer<typeof HesapSagligiSemasi>;

export const KotaPenceresiSemasi = z.strictObject({
  ad: z.string().min(1).max(64),
  /** 0..1; null = bilinmiyor. */
  kullanim: z.number().min(0).nullable(),
  /** ms; null = bilinmiyor. */
  sifirlanma: z.number().nullable(),
  durum: z.enum(['allowed', 'allowed_warning', 'rejected']).nullable(),
  /** Sağlayıcının model/grup etiketi (Claude model penceresi, agy model grubu); hesap geneli pencerede yok. */
  grup: z.string().min(1).max(64).nullable().optional(),
});
export type KotaPenceresi = z.infer<typeof KotaPenceresiSemasi>;

/** Plan limiti dışındaki kredi/ek kullanım hakları (Claude extra_usage, Codex kredi ve sıfırlama, agy AI kredisi). */
export const KrediDurumuSemasi = z.strictObject({
  /** Limit dolunca krediyle sürer mi; bilinmiyorsa null. */
  etkin: z.boolean().nullable(),
  /** Kalan bakiye (sağlayıcı birimi: Codex kredi, agy AI kredisi); bilinmiyorsa null. */
  bakiye: z.number().nullable(),
  /** Aylık ek kullanım limitinin dolu oranı (0..1, Claude); bilinmiyorsa null. */
  kullanim: z.number().min(0).nullable(),
  sinirsiz: z.boolean(),
  /** Ek kullanım kapalıysa sağlayıcının neden kodu (Claude `disabled_reason`, ör. `out_of_credits`). */
  kapaliNedeni: z.string().regex(/^[a-z0-9_]{1,40}$/).nullable().optional(),
  /** Harcama denetimi sınırına ulaşıldı mı (Codex `spendControlReached`). */
  harcamaSiniriDolu: z.boolean().optional(),
  /** Kullanılabilir ücretsiz limit sıfırlama hakkı (Codex `rateLimitResetCredits.availableCount`). */
  ucretsizSifirlama: z.int().nonnegative().optional(),
});
export type KrediDurumu = z.infer<typeof KrediDurumuSemasi>;

export const HesapGorunumuSemasi = z.strictObject({
  hesapId: Kimlik,
  saglayici: z.enum(['claude', 'codex', 'agy']),
  saglik: HesapSagligiSemasi,
  pencereler: z.array(KotaPenceresiSemasi),
  /** Haftalık pencere kullanımı (0..1); güncel gözlem yoksa null. */
  haftalik: z.number().min(0).nullable(),
  limitBitis: z.number().nullable(),
  /** Son gözlem zamanı (ms); hiç gözlem yoksa null — yüzde "bilinmiyor" gösterilir. */
  gozlemTs: z.number().nullable(),
  kaynak: z.enum(['yokla', 'kosu', 'yok']),
  ofisDurUstunde: z.boolean(),
  tasarrufUstunde: z.boolean(),
  not: z.string().max(500).nullable(),
  /** Son yoklamanın kredi durumu (bellekte; host yeniden başlayınca ilk yoklamaya dek null). */
  kredi: KrediDurumuSemasi.nullable().optional(),
  /** Son yoklamanın model listesi (yalnız Claude); hiç yoklanmadıysa ya da eski kayıtta yok. */
  modeller: z.array(ModelSecenegiSemasi).max(MODEL_LISTESI_AZAMI).optional(),
});
export type HesapGorunumu = z.infer<typeof HesapGorunumuSemasi>;

export const HesapYoklaParamsSemasi = z.strictObject({ hesapId: OfisKimligi.optional() });
export type HesapYoklaParams = z.infer<typeof HesapYoklaParamsSemasi>;
export const HesapYoklaSonucuSemasi = z.strictObject({ hesaplar: z.array(HesapGorunumuSemasi) });
export type HesapYoklaSonucu = z.infer<typeof HesapYoklaSonucuSemasi>;

// --- Ofis olayları (gevşek şemalı `gorev.*`, `adim.*`, `hesap.durum` yükleri) ---

export const GOREV_OLAY_TURLERI = [
  'gorev.olustu', 'gorev.basladi', 'gorev.bitti', 'gorev.iptal', 'gorev.hata',
  'adim.kuyrukta', 'adim.basladi', 'adim.bitti', 'adim.hata',
  'adim.devir',
] as const;

/** Görev/adım olayı yükü: prompt, rapor ve yol taşımaz (kayıt modu izin listesiyle uyumlu). */
const GorevOlayiTabani = {
  type: z.enum(GOREV_OLAY_TURLERI),
  ts: z.number(),
  gorevId: Kimlik,
  adimId: Kimlik.optional(),
  runId: Kimlik.optional(),
  calisanId: Kimlik,
  projeId: Kimlik.optional(),
  durum: z.union([KosuKayitDurumuSemasi, GorevDurumuSemasi]).optional(),
  neden: KosuNedeniSemasi.optional(),
  /** Koşu bitti ama onay bekleyen eylem var (ör. "1 eylem onay bekliyor"); ad içermez. */
  uyari: z.string().max(200).optional(),
};

export const AdimDevirOlayiSemasi = z.strictObject({
  ...GorevOlayiTabani,
  type: z.literal('adim.devir'),
  hedefCalisanId: Kimlik,
});
export type AdimDevirOlayi = z.infer<typeof AdimDevirOlayiSemasi>;

export const AdimKuyruktaOlayiSemasi = z.strictObject({
  ...GorevOlayiTabani,
  type: z.literal('adim.kuyrukta'),
  sira: z.int().positive().optional(),
});

export const AdimBasladiOlayiSemasi = z.strictObject({
  ...GorevOlayiTabani,
  type: z.literal('adim.basladi'),
  ozet: z.string().max(500).optional(),
});

export const GorevOlayiSemasi = z.discriminatedUnion('type', [
  AdimDevirOlayiSemasi, AdimKuyruktaOlayiSemasi, AdimBasladiOlayiSemasi,
  z.strictObject({
    ...GorevOlayiTabani,
    type: z.enum(GOREV_OLAY_TURLERI).exclude(['adim.devir', 'adim.kuyrukta', 'adim.basladi']),
  }),
]);
export type GorevOlayi = z.infer<typeof GorevOlayiSemasi>;

export const HesapDurumOlayiSemasi = z.strictObject({
  type: z.literal('hesap.durum'),
  ts: z.number(),
  hesapId: Kimlik,
  durum: HesapSagligiSemasi,
  limitBitis: z.number().optional(),
});
export type HesapDurumOlayi = z.infer<typeof HesapDurumOlayiSemasi>;

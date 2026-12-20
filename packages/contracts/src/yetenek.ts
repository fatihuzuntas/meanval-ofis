// Yetenek kaydı, probe, artefakt ve "Kim ne yapabilir" sözleşmeleri (plan §23, §25.1, M3 kabul 16-17).
import { z } from 'zod';

export const YETENEK_SAGLAYICILARI = ['claude', 'codex', 'agy'] as const;
export const YetenekSaglayiciSemasi = z.enum(YETENEK_SAGLAYICILARI);
export type YetenekSaglayici = z.infer<typeof YetenekSaglayiciSemasi>;

/** MCP'ye bağlı yetenekler; kabul 17 ilk beşini ayrı ayrı ister, coolify altıncıdır. */
export const MCP_YETENEK_KIMLIKLERI = ['figma', 'stitch', 'ga4', 'sheets', 'blender', 'coolify'] as const;
export const KABUL_MCP_KIMLIKLERI = ['figma', 'stitch', 'ga4', 'sheets', 'blender'] as const;
export const McpYetenekKimligiSemasi = z.enum(MCP_YETENEK_KIMLIKLERI);
export type McpYetenekKimligi = z.infer<typeof McpYetenekKimligiSemasi>;

/** plan §23.2: 17 kaynak yeteneği. */
export const YETENEK_SATIR_KIMLIKLERI = [
  'resim_uret', 'resim_duzenle', 'vektor_svg', 'ui_mockup', 'video', 'ses_tts', 'web_arama',
  'url_oku', 'tarayici', 'masaustu', 'dokuman', 'kod', 'repo_oku', 'ga4_analitik',
  'coolify_deploy', 'figma_tasarim', 'blender_3d',
] as const;
export const YetenekSatirKimligiSemasi = z.enum(YETENEK_SATIR_KIMLIKLERI);
export type YetenekSatirKimligi = z.infer<typeof YetenekSatirKimligiSemasi>;

/** Ham probe (capability_probe) alanları — plan §23.4. */
export const ProbeDurumuSemasi = z.enum(['available', 'missing', 'blocked', 'unknown', 'stale']);
export type ProbeDurumu = z.infer<typeof ProbeDurumuSemasi>;
export const KanitDuzeyiSemasi = z.enum(['denendi', 'yardim_dokuman', 'tahmin']);
export type KanitDuzeyi = z.infer<typeof KanitDuzeyiSemasi>;
export const YetenekTasiyiciSemasi = z.enum(['cli', 'sdk', 'desktop']);
export type YetenekTasiyici = z.infer<typeof YetenekTasiyiciSemasi>;
/**
 * Kanıtın geldiği yer: CLI yardım/liste ya da yerel yapılandırma, Ofis koşusunda gözlenen araç, kullanıcı beyanı,
 * belge; `zaman_asimi`: yoklama süre bütçesini aştı, bu adım test edilmedi.
 */
export const YetenekKaynagiSemasi = z.enum(['cli', 'kosu', 'elle', 'belge', 'zaman_asimi']);
export type YetenekKaynagi = z.infer<typeof YetenekKaynagiSemasi>;

/** Ekranda görünen durum. "hazir" yalnız taze ve kanıtlı probe kaydıyla üretilir. */
export const YetenekDurumuSemasi = z.enum([
  'hazir', 'baglanti_gerekli', 'bilinmiyor', 'kapali', 'desteklenmiyor',
]);
export type YetenekDurumu = z.infer<typeof YetenekDurumuSemasi>;

const Kisa = z.string().min(1).max(300);

export const YetenekHucresiSemasi = z.strictObject({
  saglayici: YetenekSaglayiciSemasi,
  durum: YetenekDurumuSemasi,
  /** Probe'tan gelen kanıt düzeyi; probe yoksa null (matris tohumu kanıt sayılmaz). */
  kanit: KanitDuzeyiSemasi.nullable(),
  /** Kaynak matrisin (tohum) bu hücre için iddiası; durumu belirlemez. */
  tohumKanit: KanitDuzeyiSemasi.nullable(),
  gozlemZamani: z.int().nonnegative().nullable(),
  /** Hücre kanıtının kaynağı; probe yoksa null. Eski host göndermez. */
  kaynak: YetenekKaynagiSemasi.nullable().optional(),
  /** Tek cümle, sabit katalog metni (ad/sır yok). */
  gerekce: Kisa,
});
export type YetenekHucresi = z.infer<typeof YetenekHucresiSemasi>;

export const YetenekSatiriSemasi = z.strictObject({
  id: z.string().min(1).max(40),
  ad: Kisa,
  durum: YetenekDurumuSemasi,
  hucreler: z.array(YetenekHucresiSemasi).max(3),
  /** Birincil yönlendirme sağlayıcıları (plan §23.2). */
  rota: z.array(YetenekSaglayiciSemasi).max(3),
  dogrudanUretimYok: z.boolean(),
  /** hazir değilse görev başlatılamaz. */
  gorevBaslatilabilir: z.boolean(),
  gerekce: Kisa,
  /** Başlatılamıyorsa elle devam yolu (tek cümle). */
  elleDevam: Kisa.nullable(),
});
export type YetenekSatiri = z.infer<typeof YetenekSatiriSemasi>;

export const YetenekListeParamsSemasi = z.strictObject({
  saglayici: YetenekSaglayiciSemasi.optional(),
  durum: YetenekDurumuSemasi.optional(),
  /** Ekran açılışı: son yoklama 24 saatten eskiyse önce sıfır token yoklama yapılır. */
  tazele: z.boolean().optional(),
});
export type YetenekListeParams = z.infer<typeof YetenekListeParamsSemasi>;

export const YetenekListeSonucuSemasi = z.strictObject({
  /** 17 kaynak yeteneği. */
  satirlar: z.array(YetenekSatiriSemasi),
  /** MCP yetenekleri (figma, stitch, ga4, sheets, blender, coolify): kabul 17. */
  mcp: z.array(YetenekSatiriSemasi),
  /** Son CLI/yapılandırma yoklaması (koşu gözlemi ve beyan sayılmaz). */
  sonYoklama: z.int().nonnegative().nullable(),
  /** Son yoklama yok ya da 24 saatten eski: ekran `tazele` ile ister. */
  yoklamaGerekli: z.boolean().optional(),
  /** Bu çağrıda otomatik sıfır token yoklama yapıldı. */
  otomatikYoklandi: z.boolean().optional(),
});
export type YetenekListeSonucu = z.infer<typeof YetenekListeSonucuSemasi>;

/** Renderer yol/sunucu adı göndermez; yalnız hangi sağlayıcıların yoklanacağını seçer. */
export const YetenekYoklaParamsSemasi = z.strictObject({
  saglayicilar: z.array(YetenekSaglayiciSemasi).min(1).max(3).optional(),
});
export type YetenekYoklaParams = z.infer<typeof YetenekYoklaParamsSemasi>;

export const YetenekYoklaSonucuSemasi = z.strictObject({
  yoklananSaglayicilar: z.array(YetenekSaglayiciSemasi),
  probeSayisi: z.int().nonnegative(),
  degisen: z.int().nonnegative(),
  /** Prompt gönderilmedi: yalnız --version/--help/liste komutları ve yerel dosyalar (sıfır token). */
  promptGonderilmedi: z.literal(true),
  durumlar: z.record(z.string(), YetenekDurumuSemasi),
  /** Süre bütçesi aşıldı: kalan adımlar "test edilmedi" (kaynak `zaman_asimi`) yazıldı. Eski host göndermez. */
  zamanAsimi: z.boolean().optional(),
  /** Yoklama hataları (sabit, sırsız metin; ham CLI çıktısı yok). Eski host göndermez. */
  hatalar: z.array(z.strictObject({ saglayici: YetenekSaglayiciSemasi, mesaj: Kisa })).max(20).optional(),
});
export type YetenekYoklaSonucu = z.infer<typeof YetenekYoklaSonucuSemasi>;

// ---------- artefakt (plan §23.4) ----------

export const ArtifactTurleri = ['image', 'svg', 'document', 'audio', 'video', 'other'] as const;
export const ArtifactTuruSemasi = z.enum(ArtifactTurleri);
export type ArtifactTuru = z.infer<typeof ArtifactTuruSemasi>;

export const ArtifactSemasi = z.strictObject({
  id: z.string().min(1).max(200),
  runId: z.string().min(1).max(200),
  projectId: z.string().min(1).max(200).nullable(),
  kind: ArtifactTuruSemasi,
  sourcePath: z.string().min(1).nullable(),
  localPath: z.string().min(1),
  mime: z.string().min(1).max(100),
  size: z.int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  producerProvider: z.enum(['claude', 'codex', 'agy', 'demo']),
  requestedModel: z.string().max(200).nullable(),
  effectiveModel: z.string().max(200).nullable(),
  parentArtifactId: z.string().min(1).nullable(),
  createdAt: z.int().nonnegative(),
});
export type ArtifactKaydi = z.infer<typeof ArtifactSemasi>;

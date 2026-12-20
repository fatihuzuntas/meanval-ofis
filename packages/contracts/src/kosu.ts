// Koşu sözleşmesi (plan §6.1, §6.2): adaptörlerin ortak giriş/çıkış şemaları.
// Bu dosya tipin tek kaynağıdır; adaptörler ve host buradan alır.
import { z } from 'zod';
import { EffortSemasi, KrediDurumuSemasi, MODEL_LISTESI_AZAMI, ModelSecenegiSemasi } from './gorev.js';
import { GorevSorusuSemasi } from './gorevSorusu.js';
import { DisEylemTuruSemasi } from './olaylar.js';
import { ModRevSemasi } from './rpc.js';

export const SaglayiciIdSemasi = z.enum(['claude', 'codex', 'agy', 'demo']);
export type SaglayiciId = z.infer<typeof SaglayiciIdSemasi>;

export const ErisimSemasi = z.enum(['tam', 'salt-okunur', 'aracsiz']);
export type Erisim = z.infer<typeof ErisimSemasi>;

const Kimlik = z.string().min(1);

export const KosuTanimiSemasi = z.object({
  runId: Kimlik,
  calisanId: Kimlik,
  hesapId: Kimlik,
  // Proje kökü (rol çalışanında görevde seçilen proje ya da çalışan klasörü).
  cwd: Kimlik,
  // Çalışanın kendi klasörü.
  ekDizinler: z.array(Kimlik),
  ekler: z.array(Kimlik).optional(),
  model: Kimlik,
  effort: EffortSemasi.optional(),
  erisim: ErisimSemasi,
  kalkan: z.boolean(),
  // Görev + (zincirde) önceki rapor; her zaman stdin'den gider.
  prompt: z.string(),
  // İş tanımı + ofis kuralları + çalışan uygulama bilgisi.
  ekTalimat: z.string(),
  resumeSessionId: Kimlik.optional(),
  tavan: z.object({
    maxTurns: z.int().positive(),
    maxBudgetUsd: z.number().positive().optional(),
    zamanAsimiDk: z.number().positive(),
  }),
});
export type KosuTanimi = z.infer<typeof KosuTanimiSemasi>;

export const TasiyiciYetenekleriSemasi = z.strictObject({
  kosuIciOnay: z.boolean(),
  aracOlaylari: z.boolean(),
  resume: z.boolean(),
  usage: z.boolean(),
  kotaYuzdesi: z.boolean(),
  osSandbox: z.boolean(),
  /** Süren koşuya ara mesaj (Claude akış girdisi). */
  araMesaj: z.boolean().optional(),
});
export type TasiyiciYetenekleri = z.infer<typeof TasiyiciYetenekleriSemasi>;

const KosuTabani = {
  ts: z.number(),
  modRev: ModRevSemasi.optional(),
  provider: SaglayiciIdSemasi,
  accountId: Kimlik,
  runId: Kimlik,
  sessionId: Kimlik.optional(),
  seq: z.int().nonnegative(),
  /** Koşu hassas görevde (`ozel`/`finans`): içerik boşaltıldı; renderer görevin tüm akışını içeriksiz çizer. */
  hassas: z.literal(true).optional(),
};

/**
 * §6.2 olay modeli aynen; S1-S3 bulgularının gerektirdiği isteğe bağlı alanlar:
 * `started.pid` (S1 pid kaydı), `tool_use.araId` (başla/bitir eşlemesi) ve `reddedildi`
 * (agy `denied_actions`, Claude ret), `error.kod` (S1 `model_not_found` gibi),
 * `done.reddedilenler` (S3: çıkış 0 + SUCCESS iken ret yalnız buradan görünür); canlı akış için
 * `tool_use.ustAraId`/`akisAdi` (alt ajan ve iş akışı) ve `bilgi.araId` (ilerleme satırının görevi).
 */
export const KosuOlayiSemasi = z.discriminatedUnion('type', [
  z.object({ ...KosuTabani, type: z.literal('started'), pid: z.int().positive().optional() }),
  z.object({ ...KosuTabani, type: z.literal('text'), text: z.string() }),
  z.object({ ...KosuTabani, type: z.literal('reasoning'), text: z.string() }),
  z.object({
    ...KosuTabani,
    type: z.literal('tool_use'),
    phase: z.enum(['start', 'end']),
    kind: z.enum(['command', 'file_change', 'read', 'search', 'mcp', 'web_search', 'subagent']),
    ad: z.string(),
    ozet: z.string(),
    ok: z.boolean().optional(),
    araId: z.string().optional(),
    reddedildi: z.boolean().optional(),
    /** Üst araç/görev kimliği (alt ajan içi araç, iç içe görev); girinti için. */
    ustAraId: z.string().max(200).optional(),
    /** İş akışı adı (Claude local_workflow görevi). */
    akisAdi: z.string().max(200).optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('waiting_permission'),
    reqId: Kimlik,
    tur: DisEylemTuruSemasi,
    ozet: z.string(),
  }),
  z.object({
    ...KosuTabani, type: z.literal('permission_resolved'), reqId: Kimlik, izin: z.boolean(),
    uzak: z.literal(true).optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('usage'),
    in: z.int().nonnegative(),
    out: z.int().nonnegative(),
    cache: z.int().nonnegative().optional(),
    costUsd: z.number().nonnegative().optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('rate_limit'),
    status: z.enum(['allowed', 'allowed_warning', 'rejected']),
    window: z.string(),
    utilization: z.number().nonnegative().optional(),
    resetsAt: z.number().optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('bilgi'),
    /**
     * sikistirma: bağlam özetlendi; mcp: MCP sunucusu bağlanamadı; yapilacaklar: ajanın TodoWrite listesi;
     * mesaj: Kullanıcının ara mesajı iletildi; kesildi: tur kullanıcının isteğiyle kesildi;
     * ilerleme: arka plan görevi/alt ajan ilerlemesi (`araId` görev kimliği; yalnız saklanır, telefona gitmez).
     */
    tur: z.enum(['sikistirma', 'mcp', 'yapilacaklar', 'mesaj', 'kesildi', 'uzaktan', 'ilerleme']),
    metin: z.string().max(2000),
    araId: z.string().max(200).optional(),
    /** yapilacaklar: alt ajanın listesiyse üst Agent/Task çağrısının kimliği (ana listeden ayrı tutulur). */
    ustAraId: z.string().max(200).optional(),
    onceToken: z.int().nonnegative().optional(),
    sonraToken: z.int().nonnegative().optional(),
    yapilacaklar: z.array(z.strictObject({
      metin: z.string().max(500), durum: z.enum(['bekliyor', 'suruyor', 'bitti']),
    })).max(50).optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('done'),
    rapor: z.string(),
    reddedilenler: z.array(z.string()).optional(),
    /** Ajan seçenekli soru sorup durduysa (Claude AskUserQuestion); seçim `gorev.yanitla` ile gider. */
    soru: GorevSorusuSemasi.optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('error'),
    mesaj: z.string(),
    kurtarilabilir: z.boolean(),
    kod: z.string().optional(),
  }),
]);
export type KosuOlayi = z.infer<typeof KosuOlayiSemasi>;

type TabanAlanlari = 'provider' | 'accountId' | 'runId' | 'sessionId' | 'seq' | 'ts' | 'modRev' | 'hassas';
type DagitikOmit<T> = T extends unknown ? Omit<T, TabanAlanlari> : never;
/** Adaptörün ürettiği ham olay gövdesi; kimlik, seq ve ts normalizer'da eklenir. */
export type KosuOlayiGovdesi = DagitikOmit<KosuOlayi>;

export const KosuDurumuSemasi = z.enum(['tamam', 'hata', 'iptal', 'zamanAsimi', 'limitli']);
export type KosuDurumu = z.infer<typeof KosuDurumuSemasi>;

export const KosuSonucuSemasi = z.object({
  durum: KosuDurumuSemasi,
  rapor: z.string(),
  sessionId: Kimlik.optional(),
  cikisKodu: z.int().nullable(),
  // S3: `denied_actions` boş değilse koşu "tamam" olsa da ret sayılır.
  reddedilenler: z.array(z.string()),
  hata: z.string().optional(),
  kullanim: z.object({
    in: z.int().nonnegative(),
    out: z.int().nonnegative(),
    cache: z.int().nonnegative().optional(),
    costUsd: z.number().nonnegative().optional(),
  }).optional(),
});
export type KosuSonucu = z.infer<typeof KosuSonucuSemasi>;

export const HesapDurumuSemasi = z.object({
  hesapId: Kimlik,
  durum: z.enum(['hazir', 'limitli', 'oturumYok', 'kurulumYok', 'bilinmiyor']),
  surum: z.string().optional(),
  kotaYuzdesi: z.number().nonnegative().optional(),
  resetsAt: z.number().optional(),
  not: z.string().optional(),
  // Pencere bazlı kota (Claude get_usage, Codex app-server, agy /usage); yoksa yalnız `kotaYuzdesi` kullanılır.
  pencereler: z.array(z.object({
    ad: z.string().min(1).max(64),
    kullanim: z.number().min(0).max(1).nullable(),
    sifirlanma: z.number().nullable(),
    grup: z.string().min(1).max(64).optional(),
  })).max(16).optional(),
  kredi: KrediDurumuSemasi.optional(),
  /** Claude `supportedModels()`: seçilebilir modeller ve destekledikleri effort düzeyleri. */
  modeller: z.array(ModelSecenegiSemasi).max(MODEL_LISTESI_AZAMI).optional(),
});
export type HesapDurumu = z.infer<typeof HesapDurumuSemasi>;

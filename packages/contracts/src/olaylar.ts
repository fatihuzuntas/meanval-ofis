import { z } from 'zod';
import { GorevSorusuSemasi } from './gorevSorusu.js';
import { ModRevSemasi } from './rpc.js';

const KosuSaglayiciSemasi = z.enum(['claude', 'codex', 'agy', 'demo']);
export const DisEylemTuruSemasi = z.enum([
  'git.push', 'deploy', 'yayin', 'mesaj', 'odeme',
  'db.canli', 'silme.kalici', 'uzak.kabuk', 'mcp.dis', 'tarayici',
]);

const KimlikSemasi = z.string().min(1);
const OlayTabani = {
  ts: z.number(),
  modRev: ModRevSemasi.optional(),
};

const KosuTabani = {
  ...OlayTabani,
  provider: KosuSaglayiciSemasi,
  accountId: KimlikSemasi,
  runId: KimlikSemasi,
  sessionId: KimlikSemasi.optional(),
  seq: z.int().nonnegative(),
  /** kosu.ts KosuTabani ile aynı: hassas görevin içeriği boşaltılmış koşu olayı. */
  hassas: z.literal(true).optional(),
};

const OfisOlayTuruSemasi = z.enum([
  'gorev.olustu', 'gorev.basladi', 'gorev.bitti', 'gorev.iptal', 'gorev.hata',
  'plan.hazir',
  'adim.kuyrukta', 'adim.basladi', 'adim.bitti', 'adim.hata', 'adim.devir',
  'onay.bekliyor', 'onay.cozuldu', 'onay.suresiDoldu',
  'eylem.onerildi', 'eylem.yurutuldu', 'eylem.reddedildi', 'eylem.hata',
  'proje.durum', 'proje.ipucu', 'calistir.durum', 'hesap.durum', 'rutin.tetik',
  'intake.started', 'intake.updated', 'intake.preview', 'intake.saved', 'intake.error',
  // M7: İş Kabul → proje sorumlusu teslim yürüyüşü; dış CLI ziyaretçisi (kimlik/argv yok).
  'intake.teslim', 'ziyaretci.geldi', 'ziyaretci.gitti',
  // Bekleyen yapılandırma onayı değişti (D8 YapilandirmaOnayi.tsx:107): içeriksiz; kart `config.yenidenYukle` ile yenilenir.
  'config.onayBekliyor',
  // Etkin yapılandırma özeti değişti (dalga 2 bulgu 11): içeriksiz; açık sahne `sahne.yerlesim`'i yeniden çeker.
  'config.degisti',
  'crm.saved', 'crm.error',
  'finance.updated',
  'inventory.sync', 'inventory.repo',
  'capability.changed',
  'artifact.created',
  // Koşu sonrası AI atfı taşıyan commit (plan §7.6 katman 3): kalkandan bağımsız yazılır.
  'run.attribution_hit',
  'now.updated',
  'notification.queued', 'notification.sent', 'notification.retry', 'notification.failed',
  'notification.policy_accepted',
  // İçeriksiz revizyon bildirimi: mod değişince tüm abonelere yeni modRev ulaşır (D4 abonelik.ts:65).
  'kayitModu.degisti',
  // M13: Telegram komutu (masaüstü kartı/başlatıldı), koşu worktree kartı, Coolify yazma kartı.
  'telegram.komut', 'worktree.hazir', 'coolify.yazma',
  // Keşif taraması/elle ekle-sil: yalnız sayılar, alan adı taşımaz.
  'kesif.guncellendi',
  // Müşteri yansıması eşitlendi: yalnız sayılar, ad ve tutar taşımaz.
  'musteri.guncellendi',
  // Onay kutusu kartları değişti: yalnız sayılar.
  'oneri.guncellendi',
  // Netleştirme kuyruğu/kartı değişti: yalnız sayılar.
  'netlestirme.guncellendi',
  // İş ilanı sayıları ya da vade değişti: yalnız sayılar (IlanGuncellendiOlaySemasi).
  'ilan.guncellendi',
]);

// Koşu dalları `kosu.ts` KosuOlayiSemasi ile alan alan aynıdır (S1-S3 alanları dahil); eşlik
// contracts testinde sınanır. kosu.ts bu dosyayı içe aktardığı için buradan geri alınamaz (döngü).
export const OlaySemasi = z.discriminatedUnion('type', [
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
    reqId: KimlikSemasi,
    tur: DisEylemTuruSemasi,
    ozet: z.string(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('permission_resolved'),
    reqId: KimlikSemasi,
    izin: z.boolean(),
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
    soru: GorevSorusuSemasi.optional(),
  }),
  z.object({
    ...KosuTabani,
    type: z.literal('error'),
    mesaj: z.string(),
    kurtarilabilir: z.boolean(),
    kod: z.string().optional(),
  }),
  // Ofis olaylarının yükü modül sözleşmesiyle doğrulanır.
  z.looseObject({ ...OlayTabani, type: OfisOlayTuruSemasi }),
]);

export type Olay = z.infer<typeof OlaySemasi>;

/** Sağlayıcı koşusu olay türleri (sıkı şemalı; bilinmeyen alanı düşer). */
export const KOSU_OLAY_TURLERI = [
  'started', 'text', 'reasoning', 'tool_use', 'waiting_permission',
  'permission_resolved', 'usage', 'rate_limit', 'bilgi', 'done', 'error',
] as const;
export type KosuOlayTuru = (typeof KOSU_OLAY_TURLERI)[number];

export function kosuOlayTuruMu(tur: unknown): tur is KosuOlayTuru {
  return typeof tur === 'string' && (KOSU_OLAY_TURLERI as readonly string[]).includes(tur);
}

// DB'ye yazılmış olay: abonelik imleci `id` (event.id) ile birlikte.
export const KayitliOlaySemasi = OlaySemasi.and(z.object({ id: z.int().positive() }));
export type KayitliOlay = z.infer<typeof KayitliOlaySemasi>;

// `olay.abone` sonrası host'un aynı bağlantıya yazdığı çerçeve (istek yanıtı değildir).
export const OlayCercevesiSemasi = z.strictObject({
  tur: z.literal('olay'),
  abonelikId: z.string().min(1),
  olay: KayitliOlaySemasi,
  modRev: ModRevSemasi,
});
export type OlayCercevesi = z.infer<typeof OlayCercevesiSemasi>;

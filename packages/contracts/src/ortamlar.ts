import { z } from 'zod';

export const OrtamKimligiSemasi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
export const GozlemZamaniSemasi = z.int().nonnegative();
export const GozlemAlanlari = {
  observedAt: GozlemZamaniSemasi.nullable(),
  stale: z.boolean(),
  confidence: z.enum(['verified', 'inferred', 'unknown']),
};

export const CoolifySaglikSemasi = z.enum(['saglikli', 'sagliksiz', 'healthcheck_yok', 'bilinmiyor']);
export const CoolifyDeployDurumuSemasi = z.enum([
  'queued', 'in_progress', 'finished', 'failed', 'cancelled', 'unknown',
]);
export const CoolifyDeploySemasi = z.strictObject({
  deploymentUuid: OrtamKimligiSemasi,
  deploymentStatus: CoolifyDeployDurumuSemasi,
  deploymentStartedAt: GozlemZamaniSemasi.nullable(),
  deploymentFinishedAt: GozlemZamaniSemasi.nullable(),
});
export const CoolifyUygulamasiSemasi = z.strictObject({
  uuid: OrtamKimligiSemasi,
  ad: z.string().max(160).nullable(),
  durum: z.enum(['running', 'exited', 'degraded', 'restarting', 'starting', 'stopped', 'unknown']),
  saglik: CoolifySaglikSemasi,
  fqdn: z.array(z.string().max(253)),
  sonDeploy: CoolifyDeploySemasi.nullable(),
  deployIncelendi: z.boolean(),
});
/** Son okumanın neden tamamlanamadığı; başarılı okumada null. Ham hata metni taşımaz. */
export const CoolifySorunNedeniSemasi = z.enum([
  'anahtar_yok', 'yetki', 'erisilemedi', 'zaman_asimi', 'sunucu_hatasi', 'hiz_siniri', 'desteklenmiyor',
]);
export const CoolifySorunSemasi = z.strictObject({
  neden: CoolifySorunNedeniSemasi,
  httpDurum: z.int().min(100).max(599).nullable(),
  zaman: GozlemZamaniSemasi,
});
export const CoolifyPaneliSemasi = z.strictObject({
  ...GozlemAlanlari,
  source: z.literal('coolify'),
  panelId: OrtamKimligiSemasi,
  kurumId: OrtamKimligiSemasi,
  surum: z.string().max(64).nullable(),
  durum: z.enum(['incelendi', 'incelenmedi']),
  uygulamalar: z.array(CoolifyUygulamasiSemasi),
  sorun: CoolifySorunSemasi.nullable().optional(),
});

export const McpOzetSemasi = z.strictObject({
  saglayici: z.enum(['claude', 'codex', 'agy']),
  ad: z.string().max(120),
  tur: z.enum(['stdio', 'http', 'sse']),
});
export const HijyenUyarisiSemasi = z.strictObject({
  tur: z.enum(['duz_metin_sir', 'yedek', 'izlenen_env', 'izlenen_dokum', 'env_yigini',
    'git_yok', 'egitim_belirsiz', 'ayristirma', 'okunamadi', 'global_coolify_mcp']),
  yol: z.string().max(1000).nullable(),
  satir: z.int().positive().nullable(),
  hesapId: OrtamKimligiSemasi.nullable(),
  projeId: OrtamKimligiSemasi.nullable(),
  oneri: z.string().max(300),
});
export const HijyenRaporuSemasi = z.strictObject({
  ...GozlemAlanlari,
  source: z.literal('yerel_dosya'),
  mcp: z.array(McpOzetSemasi),
  uyarilar: z.array(HijyenUyarisiSemasi),
});
export const OrtamYenileParamsSemasi = z.strictObject({ kurumId: OrtamKimligiSemasi.optional() });
export const OrtamYenileSonucuSemasi = z.strictObject({
  observedAt: GozlemZamaniSemasi,
  coolify: z.array(CoolifyPaneliSemasi),
  hijyen: HijyenRaporuSemasi,
});

/**
 * M13 (plan §7.2, §7.5): host Coolify yazma. Kart masaüstünde açılır, onaylanınca POST'u host yürütür.
 * Token Keychain `ofis.coolify.<panel>.yazma`; okuma GET allowlist'i ayrıdır.
 */
export const CoolifyYazmaFiiliSemasi = z.enum(['deploy', 'restart']);
export const CoolifyYazmaHazirlaParamsSemasi = z.strictObject({
  panelId: OrtamKimligiSemasi.max(64), uuid: OrtamKimligiSemasi.max(64), fiil: CoolifyYazmaFiiliSemasi,
});
export const CoolifyYazmaKarariParamsSemasi = z.strictObject({ kartId: z.uuid(), onay: z.boolean() });
export const CoolifyYazmaKartiSemasi = z.strictObject({
  kartId: z.uuid(),
  panelId: OrtamKimligiSemasi,
  kurumId: OrtamKimligiSemasi,
  uuid: OrtamKimligiSemasi,
  uygulamaAd: z.string().max(160).nullable(),
  fiil: CoolifyYazmaFiiliSemasi,
  durum: z.enum(['acik', 'yurutuluyor', 'yurutuldu', 'reddedildi', 'hata', 'suresi_doldu']),
  olusturma: GozlemZamaniSemasi,
  karar: GozlemZamaniSemasi.nullable(),
  deploymentUuid: OrtamKimligiSemasi.nullable(),
  mesaj: z.string().max(300).nullable(),
});

export type CoolifySaglik = z.infer<typeof CoolifySaglikSemasi>;
export type CoolifyDeploy = z.infer<typeof CoolifyDeploySemasi>;
export type CoolifyUygulamasi = z.infer<typeof CoolifyUygulamasiSemasi>;
export type CoolifySorunNedeni = z.infer<typeof CoolifySorunNedeniSemasi>;
export type CoolifySorun = z.infer<typeof CoolifySorunSemasi>;
export type CoolifyPaneli = z.infer<typeof CoolifyPaneliSemasi>;
export type McpOzet = z.infer<typeof McpOzetSemasi>;
export type HijyenUyarisi = z.infer<typeof HijyenUyarisiSemasi>;
export type HijyenRaporu = z.infer<typeof HijyenRaporuSemasi>;
export type OrtamYenileSonucu = z.infer<typeof OrtamYenileSonucuSemasi>;
export type CoolifyYazmaFiili = z.infer<typeof CoolifyYazmaFiiliSemasi>;
export type CoolifyYazmaKarti = z.infer<typeof CoolifyYazmaKartiSemasi>;

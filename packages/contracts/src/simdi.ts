import { z } from 'zod';
import { ProcDurumSemasi } from './calistir.js';
import { HesapSagligiSemasi, KrediDurumuSemasi } from './gorev.js';
import { SAGLAYICILAR, SaglayiciSemasi } from './ofisYaml.js';
import { CoolifyPaneliSemasi, GozlemAlanlari, GozlemZamaniSemasi, OrtamKimligiSemasi } from './ortamlar.js';

const Kimlik = z.string().min(1).max(200);
const Model = z.string().min(1).max(100);
const Portlar = z.array(z.int().min(1).max(65535));
const SurecKimligi = z.strictObject({
  pid: z.int().positive(), ppid: z.int().nonnegative(), pgid: z.int().nonnegative(),
  baslangic: GozlemZamaniSemasi,
});
/** M13 (plan §24): ps `%cpu` ve `rss`; yalnız ofis süreçleri ve doğrulanmış dış CLI. Komut/argv/env yok. */
const SurecKaynagi = z.strictObject({
  cpuYuzde: z.number().nonnegative().max(100_000), bellekMb: z.number().nonnegative().max(10_000_000),
  observedAt: GozlemZamaniSemasi,
});
const Calisan = z.strictObject({
  ...GozlemAlanlari,
  source: z.literal('kosu'),
  calisanId: Kimlik, gorevId: Kimlik, runId: Kimlik, projeId: Kimlik.nullable(), kurumId: Kimlik.nullable(),
  saglayici: z.enum([...SAGLAYICILAR, 'demo']), hesapId: Kimlik.nullable(), hesapEtiketi: z.string().max(100).nullable(),
  istenenModel: Model.nullable(), gercekModel: Model.nullable(), sessionId: Kimlik.nullable(),
  durum: z.enum(['kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor']),
  sonArac: z.enum(['command', 'file_change', 'read', 'search', 'mcp', 'web_search', 'subagent']).nullable(),
  ustRunId: Kimlik.nullable(),
});
const Uygulama = z.strictObject({
  ...GozlemAlanlari,
  source: z.enum(['proc', 'lsof']),
  procId: Kimlik.nullable(), projeId: Kimlik.nullable(), kurumId: Kimlik.nullable(), profilId: Kimlik.nullable(),
  baslatan: z.enum(['ofis', 'kosu', 'dis', 'bilinmiyor']), runId: Kimlik.nullable(),
  surec: SurecKimligi.nullable(), surecler: z.array(SurecKimligi),
  actualPorts: Portlar, portIliskisi: z.enum(['verified', 'unknown']),
  portObservedAt: GozlemZamaniSemasi.nullable(),
  durum: ProcDurumSemasi.nullable(), uptimeMs: GozlemZamaniSemasi.nullable(),
  kaynak: SurecKaynagi.nullable().optional(),
});
const Oturum = z.strictObject({
  ...GozlemAlanlari,
  source: z.enum(['ps', 'argv-safe', 'kosu']),
  kapsam: z.enum(['ofis', 'dis']), runId: Kimlik.nullable(), saglayici: SaglayiciSemasi,
  surec: SurecKimligi, cwd: z.string().max(1000).nullable(), projeId: Kimlik.nullable(), kurumId: Kimlik.nullable(),
  hesapId: Kimlik.nullable(), model: Model.nullable(), sessionId: Kimlik.nullable(),
  durum: z.enum(['acik', 'sona_erdi']),
  eszamanliYazmaOlasiligi: z.boolean(),
  kaynak: SurecKaynagi.nullable().optional(),
});
const KotaPenceresi = z.strictObject({
  ad: Kimlik, kullanim: z.number().nonnegative().nullable(), sifirlanma: GozlemZamaniSemasi.nullable(),
  durum: z.enum(['allowed', 'allowed_warning', 'rejected']).nullable(), ...GozlemAlanlari,
  /** Sağlayıcının model/grup etiketi (Claude model penceresi, agy model grubu). */
  grup: z.string().min(1).max(64).nullable().optional(),
});
const Kota = z.strictObject({
  ...GozlemAlanlari,
  source: z.enum(['kosu', 'yokla', 'yok']),
  hesapId: Kimlik, saglayici: SaglayiciSemasi, hesapEtiketi: z.string().max(100).nullable(),
  saglik: HesapSagligiSemasi, limitBitis: GozlemZamaniSemasi.nullable(), pencereler: z.array(KotaPenceresi),
  /** Son yoklamanın kredi durumu (account_state.windows_json `$kredi`); yoksa null. */
  kredi: KrediDurumuSemasi.nullable().optional(),
});

export const SimdiDurumParamsSemasi = z.strictObject({
  kurumId: OrtamKimligiSemasi.optional(),
  projeId: OrtamKimligiSemasi.optional(),
  calisanId: OrtamKimligiSemasi.optional(),
});
export const SimdiDurumSonucuSemasi = z.strictObject({
  observedAt: GozlemZamaniSemasi,
  eventCursor: GozlemZamaniSemasi,
  employees: z.array(Calisan), applications: z.array(Uygulama), sessions: z.array(Oturum),
  deployments: z.array(CoolifyPaneliSemasi), quotas: z.array(Kota),
  bekleyenOnay: z.int().nonnegative(),
  kurumKullanimi: z.array(z.strictObject({
    kurumId: Kimlik, tokenGirdi: z.int().nonnegative().nullable(), tokenCikti: z.int().nonnegative().nullable(),
    maliyetUsd: z.number().nonnegative().nullable(),
  })),
});

export type SimdiDurumParams = z.infer<typeof SimdiDurumParamsSemasi>;
export type SimdiDurumSonucu = z.infer<typeof SimdiDurumSonucuSemasi>;
export type SimdiSureci = z.infer<typeof SurecKimligi>;
export type SimdiCalisani = z.infer<typeof Calisan>;
export type SimdiUygulamasi = z.infer<typeof Uygulama>;
export type SimdiOturumu = z.infer<typeof Oturum>;
export type SimdiKotasi = z.infer<typeof Kota>;
export type SimdiSurecKaynagi = z.infer<typeof SurecKaynagi>;

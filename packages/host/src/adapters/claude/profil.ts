import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { TARAYICI_ARAC_ONEKI, TARAYICI_SUNUCUSU, type KosuTanimi, type OfisYaml } from '@ofis/contracts';
import { izinliKomutMetni } from '../../orkestrasyon/komut.js';
import { surecOrtami, type OrtamSecenekleri } from '../../surec/ortam.js';
import type { ClaudeSdkSecenekleri, ClaudeStdioMcp } from './sdk.js';
import { FINANS_TALIMATI } from '../../finansCalisani/talimat.js';

export interface ClaudeCalisanAyari {
  claudeAiBaglayicilari?: boolean;
  ayarlar?: 'varsayilan' | 'yalin';
  kapaliMcp?: readonly string[];
  /** Tek MCP koşu profili (onaylı YAML'dan; finans: yalnız ofis-finans SDK MCP). */
  mcpProfili?: 'blender' | 'finans';
  /** Projeye bağlı Coolify paneli (yalnız koşu profilinden; canlı YAML'dan okunmaz). */
  coolifyPanel?: string;
  /** Panelin sabitlendiği proje; koşu anında güncel bağ bununla denetlenir. */
  coolifyProje?: string;
  /** Chrome tarayıcı kipi (yalnız koşu profilinden; canlı YAML yedeği tarayıcı açmaz). */
  tarayici?: 'serbest' | 'onayli';
  /** Hesabın eşlendiği Chrome eklenti cihaz kimliği (yalnız koşu profilinden). */
  chromeCihazi?: string;
}

/** Koşuya özel MCP: enjekte edilen sunucular ve engellenen kullanıcı kapsamlı adlar. */
export interface ClaudeKosuMcp {
  sunucular?: Record<string, ClaudeStdioMcp | McpSdkServerConfigWithInstance>;
  engelli?: readonly string[];
}

const OKUMA_ARACLARI = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'];
const FINANS_MCP_ADI = 'ofis-finans';
const FINANS_ARACLARI = ['AskUserQuestion'];
// Plan Faz 5.0: Bu araçlar ölçülene dek kapalı.
export const OLCULMEMIS_ARACLAR = [
  'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup',
] as const;

/** Çalışanın (ya da proje sorumlusunun) MCP/ayar kısıtları; onaylı YAML'dan. */
export function claudeCalisanAyari(veri: OfisYaml | null, calisanId: string): ClaudeCalisanAyari {
  if (veri === null) return {};
  const projeler = veri.projeler ?? {};
  const calisan = veri.calisanlar?.find(c => c.id === calisanId);
  const ayar = calisan ??
    (calisanId !== 'constructor' && calisanId !== '__proto__' && Object.hasOwn(projeler, calisanId)
      ? projeler[calisanId]?.sorumlu : undefined);
  if (ayar === undefined) return {};
  const { ayarlar, kapaliMcp } = ayar;
  const mcpProfili = calisan?.mcpProfili;
  return {
    ...(ayarlar === undefined ? {} : { ayarlar }),
    ...(kapaliMcp && kapaliMcp.length > 0 ? { kapaliMcp: [...kapaliMcp] } : {}),
    ...(mcpProfili === undefined ? {} : { mcpProfili }),
  };
}

// Koşu profiline sabitlenen kısıtlar (devam koşusu canlı YAML'a düşmez; hesap dizini kalıbı).
const SABIT_AYARLAR = new WeakMap<KosuTanimi, ClaudeCalisanAyari>();

export function calisanAyariniSabitle(t: KosuTanimi, ayar: {
  ayarlar?: 'varsayilan' | 'yalin' | undefined; kapaliMcp?: readonly string[] | undefined;
  mcpProfili?: 'blender' | 'finans' | undefined; coolifyPanel?: string | undefined;
  tarayici?: 'serbest' | 'onayli' | undefined; chromeCihazi?: string | undefined;
}, projeId: string | null = null): void {
  SABIT_AYARLAR.set(t, {
    ...(ayar.ayarlar === undefined ? {} : { ayarlar: ayar.ayarlar }),
    ...(ayar.kapaliMcp === undefined || ayar.kapaliMcp.length === 0 ? {} : { kapaliMcp: [...ayar.kapaliMcp] }),
    ...(ayar.mcpProfili === undefined ? {} : { mcpProfili: ayar.mcpProfili }),
    ...(ayar.coolifyPanel === undefined || projeId === null ? {} : { coolifyPanel: ayar.coolifyPanel, coolifyProje: projeId }),
    ...(ayar.tarayici === undefined ? {} : { tarayici: ayar.tarayici }),
    ...(ayar.chromeCihazi === undefined ? {} : { chromeCihazi: ayar.chromeCihazi }),
  });
}

export function sabitCalisanAyari(t: KosuTanimi): ClaudeCalisanAyari | undefined {
  return SABIT_AYARLAR.get(t);
}

// Ayar örtüsü kullanıcı ayarlarındaki yedek modeli kapatır.
type ClaudeProfilSecenekleri = ClaudeSdkSecenekleri & { settings: { fallbackModel: [] } };

export function aracsizProfil(systemPrompt: string) {
  return {
    tools: [],
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    settings: { disableClaudeAiConnectors: true, autoMemoryEnabled: false, attribution: false, fallbackModel: [] },
    systemPrompt,
    maxTurns: 1,
  } satisfies Pick<ClaudeProfilSecenekleri,
    'tools' | 'settingSources' | 'strictMcpConfig' | 'persistSession' | 'settings' | 'systemPrompt' | 'maxTurns'>;
}

type TasiyiciSecenekleri = Pick<
  ClaudeSdkSecenekleri, 'env' | 'spawnClaudeCodeProcess' | 'abortController' | 'pathToClaudeCodeExecutable'
>;
type OnaySecenekleri = Pick<ClaudeSdkSecenekleri, 'hooks' | 'canUseTool'>;

export function claudeKosuSecenekleri(
  t: KosuTanimi,
  calisan: ClaudeCalisanAyari,
  tasiyici: TasiyiciSecenekleri,
  onay: OnaySecenekleri,
  ask: readonly string[],
  mcp: ClaudeKosuMcp = {},
): ClaudeProfilSecenekleri {
  const finans = calisan.mcpProfili === 'finans';
  const ortak = {
    // Tam erişimde auto (Kullanıcı, 27 Kas); finans çalışanında default: canUseTool kalkan kapalıysa bile silmeyi kartlar (spike S15).
    ...tasiyici, cwd: t.cwd, model: t.model, permissionMode: t.erisim === 'tam' && !finans ? 'auto' as const : 'default' as const,
    ...(t.effort === undefined ? {} : { effort: t.effort }),
    // Yalnız devam koşusundaki izinli komut yerel komut olarak dağıtılır; diğer her prompt yazıldığı gibi gider.
    ...(t.resumeSessionId !== undefined && izinliKomutMetni(t.prompt) !== null ? {} : { verbatimPrompts: true as const }),
    ...(t.resumeSessionId === undefined ? {} : { resume: t.resumeSessionId }),
    ...(t.tavan.maxBudgetUsd === undefined ? {} : { maxBudgetUsd: t.tavan.maxBudgetUsd }),
  };
  if (t.erisim === 'aracsiz') {
    return { ...ortak, ...aracsizProfil(t.ekTalimat) };
  }

  const saltOkunur = t.erisim === 'salt-okunur';
  const yalin = saltOkunur || finans || calisan.ayarlar === 'yalin';
  // Finans profili yalnız ofis-finans SDK MCP'sini alır; salt-okunur normal koşuya MCP verilmez.
  const finansSunucu = finans ? mcp.sunucular?.[FINANS_MCP_ADI] : undefined;
  const sunucular = finans
    ? (finansSunucu === undefined ? undefined : { [FINANS_MCP_ADI]: finansSunucu })
    : saltOkunur || mcp.sunucular === undefined || Object.keys(mcp.sunucular).length === 0
      ? undefined : mcp.sunucular;
  const engelli = yalin ? [] : [...new Set(mcp.engelli ?? [])];
  const tarayiciAcik = !finans && t.erisim === 'tam' && t.kalkan
    && onay.hooks !== undefined && onay.canUseTool !== undefined
    && calisan.tarayici !== undefined && calisan.chromeCihazi !== undefined;
  // coolify-ofis `search_docs` ilk aramada coolify.io'ya istek atar (yalnız yerel kuralı): araç kapalı.
  // Tarayıcı açıksa cihaz değiştirmeyi yasakla; kapalıysa savunma olarak tüm claude-in-chrome'u engelle.
  const kapali = [...new Set([
    ...(calisan.kapaliMcp ?? []).map(ad => `mcp__${ad}`),
    ...(sunucular?.['coolify-ofis'] === undefined ? [] : ['mcp__coolify-ofis__search_docs']),
    tarayiciAcik ? `${TARAYICI_ARAC_ONEKI}switch_browser` : `mcp__${TARAYICI_SUNUCUSU}`,
  ])];
  const araclar = finans ? [...FINANS_ARACLARI] : saltOkunur ? [...OKUMA_ARACLARI] : undefined;
  return {
    ...ortak,
    ...onay,
    ...(tarayiciAcik ? { extraArgs: { chrome: null } } : {}),
    additionalDirectories: t.ekDizinler,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: finans ? `${t.ekTalimat}\n\n${FINANS_TALIMATI}` : t.ekTalimat },
    settingSources: yalin ? [] : ['user', 'project'],
    ...(yalin ? { strictMcpConfig: true } : {}),
    ...(araclar === undefined ? {} : { tools: araclar }),
    ...(sunucular === undefined ? {} : { mcpServers: { ...sunucular }, mcpServersDelivery: 'initialize' as const }),
    settings: {
      disableClaudeAiConnectors: yalin || calisan.claudeAiBaglayicilari !== true,
      enableArtifact: false,
      autoMemoryEnabled: false,
      attribution: { commit: '', pr: '' },
      fallbackModel: [],
      ...(ask.length === 0 ? {} : { permissions: { ask: [...ask] } }),
      ...(engelli.length === 0 ? {} : { deniedMcpServers: engelli.map(serverName => ({ serverName })) }),
    },
    disallowedTools: [...kapali, ...OLCULMEMIS_ARACLAR],
    maxTurns: t.tavan.maxTurns,
  };
}

export type ClaudeKosuOrtami = Pick<OrtamSecenekleri, 'ek' | 'projeSirlari' | 'kanca'>;

export function claudeOrtami(configDizini?: string, sec: ClaudeKosuOrtami = {}): NodeJS.ProcessEnv {
  const disla = /^(CLAUDE|ANTHROPIC|AI_AGENT|OTEL|SENTRY|ENABLE_TELEMETRY)/i;
  const ayikla = (kaynak: NodeJS.ProcessEnv) => Object.fromEntries(
    Object.keys(kaynak).filter(ad => !disla.test(ad)).map(ad => [ad, kaynak[ad]]),
  );
  const env = surecOrtami(ayikla(process.env), {
    ...sec,
    ...(sec.ek === undefined ? {} : { ek: ayikla(sec.ek) }),
    ...(sec.projeSirlari === undefined ? {} : { projeSirlari: ayikla(sec.projeSirlari) }),
  });
  return {
    ...env,
    ...(configDizini === undefined ? {} : { CLAUDE_CONFIG_DIR: configDizini }),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
  };
}

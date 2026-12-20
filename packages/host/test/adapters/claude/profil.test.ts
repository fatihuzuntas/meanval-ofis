import { readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import {
  aracsizProfil, calisanAyariniSabitle, claudeCalisanAyari, sabitCalisanAyari, type ClaudeCalisanAyari,
} from '../../../src/adapters/claude/profil.js';
import type { ClaudeKalkan } from '../../../src/adapters/claude/onay.js';
import type { ClaudeQuery, ClaudeStdioMcp } from '../../../src/adapters/claude/sdk.js';
import { mcpTamDenetlenir } from '../../../src/kalkan/desenler.js';
import { degerlendir } from '../../../src/kalkan/karar.js';
import { BASLANGIC, SONUC, kosu, sahteQuery, sahteSorgu } from './yardimci.js';
import { FINANS_TALIMATI } from '../../../src/finansCalisani/talimat.js';

function stdioEnv(sunucular: Record<string, ClaudeStdioMcp | McpSdkServerConfigWithInstance> | undefined, ad: string) {
  const s = sunucular?.[ad];
  return s && 'command' in s ? s.env : undefined;
}

it('S1 araçsız profilini query seçeneklerine aynen geçirir', async () => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({ query, calisanAyari: () => ({ claudeAiBaglayicilari: true, kapaliMcp: ['takvim'] }) });
  await adaptor.baslat(kosu({ erisim: 'aracsiz' }), () => undefined).bitti;
  const girdi = query.mock.calls[0]?.[0];
  expect(girdi?.options).toMatchInlineSnapshot({
    env: expect.any(Object), abortController: expect.any(AbortController), spawnClaudeCodeProcess: expect.any(Function),
  }, `
    {
      "abortController": Any<AbortController>,
      "cwd": "/proje",
      "env": Any<Object>,
      "maxTurns": 1,
      "model": "sonnet",
      "permissionMode": "default",
      "persistSession": false,
      "settingSources": [],
      "settings": {
        "attribution": false,
        "autoMemoryEnabled": false,
        "disableClaudeAiConnectors": true,
        "fallbackModel": [],
      },
      "spawnClaudeCodeProcess": Any<Function>,
      "strictMcpConfig": true,
      "systemPrompt": "Ofis kuralları",
      "tools": [],
      "verbatimPrompts": true,
    }
  `);
  expect(girdi).toMatchObject({ prompt: 'Görev metni', options: aracsizProfil('Ofis kuralları') });
});

it.each(['tam', 'salt-okunur', 'aracsiz'] as const)('fallbackModel %s profilde yalnız ayar örtüsünde boş listedir', async (erisim) => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({ query });
  await adaptor.baslat(kosu({ erisim }), () => undefined).bitti;
  const secenekler = query.mock.calls[0]?.[0].options;
  expect(secenekler).toHaveProperty('settings.fallbackModel', []);
  expect(secenekler).not.toHaveProperty('fallbackModel');
});

it('araçsız görüşme için sahte SDK geçici hesapta oturum dökümü oluşturmaz', async () => {
  const hesap = await mkdtemp(join(tmpdir(), 'claude-oturum-'));
  try {
    const query: ClaudeQuery = ({ prompt, options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        const dizin = join(options.env.CLAUDE_CONFIG_DIR ?? '', 'projects');
        if (options.persistSession !== false) {
          await mkdir(dizin, { recursive: true });
          await writeFile(join(dizin, 'oturum.jsonl'), String(prompt));
        }
        yield BASLANGIC;
        yield SONUC;
      },
    });
    const adaptor = new ClaudeAdaptor({ query, hesapDizini: () => hesap });
    expect(await adaptor.baslat(kosu({ erisim: 'aracsiz' }), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
    expect(await readdir(hesap)).toEqual([]);
    expect(await adaptor.baslat(kosu(), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
    expect(await readdir(join(hesap, 'projects'))).toEqual(['oturum.jsonl']);
  } finally {
    await rm(hesap, { recursive: true, force: true });
  }
});

it('tam profilde kaynakları ve çalışan bazında bağlayıcı tercihlerini uygular', async () => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({
    query, gomuluIkili: '/bundle/bin/claude', hesapDizini: () => '/hesap',
    calisanAyari: id => id === 'ozel' ? { claudeAiBaglayicilari: true, kapaliMcp: ['takvim'] } : {},
    kosuOrtami: t => ({
      ek: { CLAUDE_CODE_OAUTH_TOKEN: 'sahte', ENABLE_TELEMETRY: '1', GIT_CONFIG_COUNT: '42' },
      kanca: { OFIS_RUN_ID: t.runId, OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini: '/git-kanca' },
    }),
  });
  await adaptor.baslat(kosu(), () => undefined).bitti;
  await adaptor.baslat(kosu({
    calisanId: 'ozel', kalkan: false, resumeSessionId: 'eski-oturum', effort: 'xhigh',
    tavan: { maxTurns: 3, maxBudgetUsd: 0.5, zamanAsimiDk: 1 },
  }), () => undefined).bitti;
  const varsayilan = query.mock.calls[0]?.[0].options;
  const ozel = query.mock.calls[1]?.[0].options;
  expect(varsayilan).toMatchObject({
    permissionMode: 'auto', settingSources: ['user', 'project'], additionalDirectories: ['/calisan'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'Ofis kuralları' },
    disallowedTools: ['mcp__claude-in-chrome', 'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
    settings: { disableClaudeAiConnectors: true, enableArtifact: false, autoMemoryEnabled: false, attribution: { commit: '', pr: '' } },
    pathToClaudeCodeExecutable: '/bundle/bin/claude',
  });
  expect(varsayilan?.env).toMatchObject({
    CLAUDE_CONFIG_DIR: '/hesap', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/git-kanca',
  });
  expect(varsayilan?.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
  expect(varsayilan?.env).not.toHaveProperty('ENABLE_TELEMETRY');
  expect(ozel).toMatchObject({
    // Tarayıcısız koşuda claude-in-chrome savunma olarak engelli.
    settings: { disableClaudeAiConnectors: false, enableArtifact: false },
    disallowedTools: ['mcp__takvim', 'mcp__claude-in-chrome', 'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
    resume: 'eski-oturum', effort: 'xhigh', maxTurns: 3, maxBudgetUsd: 0.5,
  });
  expect(ozel?.hooks).toBeUndefined();
  expect(ozel?.canUseTool).toEqual(expect.any(Function));
  expect(ozel?.env).not.toHaveProperty('OFIS_KANCA_TOKEN');
  expect(ozel?.env).not.toHaveProperty('GIT_CONFIG_COUNT');
});

it('salt-okunur profili yerleşik okuma araçlarıyla sınırlar ve yalın ayarı uygular', async () => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({ query, calisanAyari: () => ({ claudeAiBaglayicilari: true, ayarlar: 'yalin' }) });
  await adaptor.baslat(kosu({ erisim: 'salt-okunur' }), () => undefined).bitti;
  await adaptor.baslat(kosu(), () => undefined).bitti;
  const salt = query.mock.calls[0]?.[0].options;
  const yalin = query.mock.calls[1]?.[0].options;
  expect(salt?.tools).toEqual(['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch']);
  for (const options of [salt, yalin]) {
    expect(options).toMatchObject({
      settingSources: [], strictMcpConfig: true,
      settings: { autoMemoryEnabled: false, disableClaudeAiConnectors: true, enableArtifact: false },
    });
  }
  expect(yalin?.tools).toBeUndefined();
  expect(yalin?.pathToClaudeCodeExecutable).toBeUndefined();
});

const TOKEN = 'SAHTE-coolify-token-5d2e';
const OFIS_MCP = { command: '/node', args: ['/paket/index.js'], env: { COOLIFY_BASE_URL: 'https://panel.example', COOLIFY_ACCESS_TOKEN: TOKEN } };

/** Gerçek muafiyet kuralıyla sahte kalkan: `cikar` verilen kalkan.yaml ayarı. */
const kalkanIle = (cikar: string[] = []): ClaudeKalkan => ({
  degerlendir: () => undefined, mcpDenetler: (_t, sunucu) => mcpTamDenetlenir({ cikar }, sunucu),
});

function mcpAdaptoru(calisan: ClaudeCalisanAyari, hesapDizini?: string, kalkan: ClaudeKalkan | null = kalkanIle()) {
  const { query } = sahteQuery();
  const mcpSunuculari = vi.fn(async () => ({ 'coolify-ofis': OFIS_MCP }));
  const eskiMcpAdlari = vi.fn(async () => ['coolify-ark', 'coolify-selvi', 'coolify-ofis']);
  const adaptor = new ClaudeAdaptor({
    query, calisanAyari: () => calisan, mcpSunuculari, eskiMcpAdlari, ...(kalkan === null ? {} : { kalkan }),
    ...(hesapDizini === undefined ? {} : { hesapDizini: () => hesapDizini }),
  });
  return { query, adaptor, mcpSunuculari, eskiMcpAdlari };
}

it('bağlı projede coolify-ofis initialize ile verilir, eski global adlar engellenir; token yalnız sunucu env\'inde', async () => {
  const { query, adaptor, mcpSunuculari, eskiMcpAdlari } = mcpAdaptoru({ coolifyPanel: 'ark', coolifyProje: 'site' });
  const olaylar: unknown[] = [];
  await adaptor.baslat(kosu(), o => olaylar.push(o)).bitti;
  const options = query.mock.calls[0]?.[0].options;
  expect(mcpSunuculari).toHaveBeenCalledWith('ark', 'site');
  expect(eskiMcpAdlari).toHaveBeenCalledWith(undefined);
  expect(Object.keys(options?.mcpServers ?? {})).toEqual(['coolify-ofis']);
  expect(options?.mcpServersDelivery).toBe('initialize');
  expect(options?.settings.deniedMcpServers).toEqual([{ serverName: 'coolify-ark' }, { serverName: 'coolify-selvi' }]);
  expect(stdioEnv(options?.mcpServers, 'coolify-ofis')?.COOLIFY_ACCESS_TOKEN).toBe(TOKEN);
  expect(JSON.stringify({ ...options, mcpServers: undefined })).not.toContain(TOKEN);
  expect(JSON.stringify(olaylar)).not.toContain(TOKEN);
  expect(options?.strictMcpConfig).toBeUndefined();
  // Kalkanlı koşu: sunucu kendi elicitation sorusunu sormaz (kalkan kartı insan onayıdır).
  expect(stdioEnv(options?.mcpServers, 'coolify-ofis')?.COOLIFY_MCP_ELICITATION).toBe('off');
  expect(stdioEnv(options?.mcpServers, 'coolify-ofis')).not.toHaveProperty('COOLIFY_MCP_REQUIRE_HUMAN');
  // search_docs coolify.io'ya istek atar: yalnız yerel kuralı gereği kapalı.
  expect(options?.disallowedTools).toEqual([
    'mcp__coolify-ofis__search_docs', 'mcp__claude-in-chrome', 'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup',
  ]);
});

it('kalkan.cikar Coolify\'ı muaf tutarsa sunucu sorusu kapanmaz, insan onayı zorunlu olur', async () => {
  for (const kalkan of [kalkanIle(['mcp.dis']), kalkanIle(['coolify-ofis']), kalkanIle(['mcp__coolify-ofis__application']), null]) {
    const m = mcpAdaptoru({ coolifyPanel: 'ark', coolifyProje: 'site' }, undefined, kalkan);
    await m.adaptor.baslat(kosu(), () => undefined).bitti;
    const env = stdioEnv(m.query.mock.calls[0]?.[0].options.mcpServers, 'coolify-ofis');
    expect(env).not.toHaveProperty('COOLIFY_MCP_ELICITATION');
    expect(env?.COOLIFY_MCP_REQUIRE_HUMAN).toBe('on');
  }
  // Başka sunucunun muafiyeti Coolify kartını etkilemez.
  const baska = mcpAdaptoru({ coolifyPanel: 'ark', coolifyProje: 'site' }, undefined, kalkanIle(['supabase', 'git push']));
  await baska.adaptor.baslat(kosu(), () => undefined).bitti;
  expect(stdioEnv(baska.query.mock.calls[0]?.[0].options.mcpServers, 'coolify-ofis')?.COOLIFY_MCP_ELICITATION).toBe('off');
});

it('kalkansız koşuda elicitation kapatılmaz; sabit proje yoksa çözücü çağrılmaz', async () => {
  const kalkansiz = mcpAdaptoru({ coolifyPanel: 'ark', coolifyProje: 'site' });
  await kalkansiz.adaptor.baslat(kosu({ kalkan: false }), () => undefined).bitti;
  const env = stdioEnv(kalkansiz.query.mock.calls[0]?.[0].options.mcpServers, 'coolify-ofis');
  expect(env?.COOLIFY_ACCESS_TOKEN).toBe(TOKEN);
  expect(env).not.toHaveProperty('COOLIFY_MCP_ELICITATION');
  expect(env?.COOLIFY_MCP_REQUIRE_HUMAN).toBe('on');
  const projesiz = mcpAdaptoru({ coolifyPanel: 'ark' });
  await projesiz.adaptor.baslat(kosu(), () => undefined).bitti;
  expect(projesiz.mcpSunuculari).not.toHaveBeenCalled();
});

it('bağsız tam koşuda mcpServers yok ama eski adlar engelli; ek hesap kendi .claude.json\'unu okur', async () => {
  const bagsiz = mcpAdaptoru({});
  await bagsiz.adaptor.baslat(kosu(), () => undefined).bitti;
  const options = bagsiz.query.mock.calls[0]?.[0].options;
  expect(options).not.toHaveProperty('mcpServers');
  expect(options).not.toHaveProperty('mcpServersDelivery');
  expect(options?.settings.deniedMcpServers).toHaveLength(2);
  expect(bagsiz.mcpSunuculari).not.toHaveBeenCalled();

  const hesap = await mkdtemp(join(tmpdir(), 'claude-ek-hesap-'));
  try {
    const ek = mcpAdaptoru({ coolifyPanel: 'ark', coolifyProje: 'site' }, hesap);
    await ek.adaptor.baslat(kosu(), () => undefined).bitti;
    expect(ek.eskiMcpAdlari).toHaveBeenCalledWith(hesap);
    expect(Object.keys(ek.query.mock.calls[0]?.[0].options.mcpServers ?? {})).toEqual(['coolify-ofis']);
  } finally {
    await rm(hesap, { recursive: true, force: true });
  }
});

it.each([
  ['aracsiz', {}, { erisim: 'aracsiz' }],
  ['salt-okunur', {}, { erisim: 'salt-okunur' }],
  ['kapaliMcp coolify-ofis', { kapaliMcp: ['coolify-ofis'] }, {}],
  ['kapaliMcp coolify', { kapaliMcp: ['coolify'] }, {}],
  ['kapaliMcp coolify-ark', { kapaliMcp: ['Coolify-ARK'] }, {}],
] as const)('%s koşusunda enjeksiyon yok ve sır çözücüsü çağrılmaz', async (_ad, ek, tanim) => {
  const { query, adaptor, mcpSunuculari } = mcpAdaptoru({ coolifyPanel: 'ark', coolifyProje: 'site', ...ek });
  await adaptor.baslat(kosu(tanim), () => undefined).bitti;
  expect(mcpSunuculari).not.toHaveBeenCalled();
  expect(query.mock.calls[0]?.[0].options).not.toHaveProperty('mcpServers');
});

it('yalın + bağlı: strictMcpConfig ile yalnız coolify-ofis; engel listesi gerekmez', async () => {
  const { query, adaptor, eskiMcpAdlari } = mcpAdaptoru({ ayarlar: 'yalin', coolifyPanel: 'ark', coolifyProje: 'site' });
  await adaptor.baslat(kosu(), () => undefined).bitti;
  const options = query.mock.calls[0]?.[0].options;
  expect(options).toMatchObject({ strictMcpConfig: true, settingSources: [], mcpServersDelivery: 'initialize' });
  expect(Object.keys(options?.mcpServers ?? {})).toEqual(['coolify-ofis']);
  expect(options?.settings).not.toHaveProperty('deniedMcpServers');
  expect(eskiMcpAdlari).not.toHaveBeenCalled();
});

it('çözücü null ya da hata verirse koşu MCP\'siz ve hatasız başlar', async () => {
  for (const cozucu of [async () => null, () => Promise.reject(new Error('keychain'))]) {
    const { query } = sahteQuery();
    const adaptor = new ClaudeAdaptor({
      query, calisanAyari: () => ({ coolifyPanel: 'ark', coolifyProje: 'site' }), mcpSunuculari: cozucu,
      eskiMcpAdlari: () => Promise.reject(new Error('okunamadı')),
    });
    expect(await adaptor.baslat(kosu(), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
    const options = query.mock.calls[0]?.[0].options;
    expect(options).not.toHaveProperty('mcpServers');
    expect(options?.settings).not.toHaveProperty('deniedMcpServers');
  }
});

it('adaptör kaynaklarında yasak izin bayrakları bulunmaz', () => {
  const dizin = new URL('../../../src/adapters/claude/', import.meta.url);
  const yasaklar = [
    ['bypass', 'Permissions'], ['--dangerously-', 'skip-permissions'],
    ['--dangerously-', 'bypass-approvals-and-sandbox'],
  ].map(parcalar => parcalar.join(''));
  for (const ad of readdirSync(dizin).filter(x => x.endsWith('.ts'))) {
    const kaynak = readFileSync(new URL(ad, dizin), 'utf8');
    for (const yasak of yasaklar) expect(kaynak, ad).not.toContain(yasak);
  }
});

it('izin modu yalnız tam erişimde auto, diğerlerinde default; bypass/acceptEdits/dontAsk hiçbir yolda yok', async () => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({ query });
  for (const erisim of ['tam', 'salt-okunur', 'aracsiz'] as const) {
    await adaptor.baslat(kosu({ erisim }), () => undefined).bitti;
  }
  const modlar = query.mock.calls.map(c => c[0].options?.permissionMode);
  expect(modlar).toEqual(['auto', 'default', 'default']);
  for (const mod of modlar) expect(['acceptEdits', 'dontAsk', ['bypass', 'Permissions'].join('')]).not.toContain(mod);
});

it('finans profili: yalnız AskUserQuestion ve ofis-finans SDK MCP, yalın/default kip, Coolify yok', async () => {
  const sunucu = createSdkMcpServer({ name: 'ofis-finans' });
  const mcpSunuculari = vi.fn(async () => ({ 'coolify-ofis': OFIS_MCP }));
  const eskiMcpAdlari = vi.fn(async () => ['coolify-ark']);
  const finansMcp = vi.fn(async () => ({ 'ofis-finans': sunucu, baska: createSdkMcpServer({ name: 'baska' }) }));
  for (const erisim of ['tam', 'salt-okunur'] as const) {
    const { query } = sahteQuery();
    const adaptor = new ClaudeAdaptor({
      query, mcpSunuculari, eskiMcpAdlari, finansMcp,
      calisanAyari: () => ({ mcpProfili: 'finans', claudeAiBaglayicilari: true, coolifyPanel: 'ark', coolifyProje: 'site' }),
    });
    await adaptor.baslat(kosu({ erisim }), () => undefined).bitti;
    const options = query.mock.calls[0]?.[0].options;
    expect(options).toMatchObject({
      tools: ['AskUserQuestion'], settingSources: [], strictMcpConfig: true, permissionMode: 'default',
      systemPrompt: { type: 'preset', preset: 'claude_code', append: `Ofis kuralları\n\n${FINANS_TALIMATI}` },
      mcpServersDelivery: 'initialize',
      settings: { disableClaudeAiConnectors: true, enableArtifact: false, autoMemoryEnabled: false, fallbackModel: [] },
    });
    expect(Object.keys(options?.mcpServers ?? {})).toEqual(['ofis-finans']);
    expect(options?.mcpServers?.['ofis-finans']).toBe(sunucu);
    expect(options?.settings).not.toHaveProperty('deniedMcpServers');
  }
  expect(mcpSunuculari).not.toHaveBeenCalled();
  expect(eskiMcpAdlari).not.toHaveBeenCalled();
  expect(finansMcp).toHaveBeenCalledTimes(2);
  // Sabitleme ve YAML okuyucu mcpProfili alanını taşır.
  const t = kosu();
  calisanAyariniSabitle(t, { mcpProfili: 'finans' });
  expect(sabitCalisanAyari(t)).toEqual({ mcpProfili: 'finans' });
  expect(claudeCalisanAyari({
    surum: 4, ofis: { ad: 'O' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
    calisanlar: [{ id: 'fin', oda: 'o', rol: 'Finans', saglayici: 'claude', hesap: 'h', mcpProfili: 'finans' }],
  }, 'fin')).toEqual({ mcpProfili: 'finans' });
});

it('finans profili: çözücü null/hata → mcpServers yok; kalkan kapalıysa bile silme PreToolUse ve canUseTool kartı açar', async () => {
  for (const finansMcp of [async () => null, () => Promise.reject(new Error('hazır değil'))]) {
    const { query } = sahteQuery();
    const adaptor = new ClaudeAdaptor({ query, finansMcp, calisanAyari: () => ({ mcpProfili: 'finans' }) });
    expect(await adaptor.baslat(kosu(), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
    expect(query.mock.calls[0]?.[0].options).not.toHaveProperty('mcpServers');
  }
  const kalkan: ClaudeKalkan = { degerlendir: (arac, t) => degerlendir(arac, t) };
  const olaylar: unknown[] = [];
  let onayla: ((izin: boolean) => void) | undefined;
  const query: ClaudeQuery = ({ options }) => ({
    ...sahteSorgu(),
    async *[Symbol.asyncIterator]() {
      const kanca = options.hooks?.PreToolUse[0]?.hooks[0];
      const ac = new AbortController();
      expect(await kanca?.({ tool_name: 'mcp__ofis-finans__odeme_sil', tool_input: { id: '1' } }, 'u1', { signal: ac.signal }))
        .toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } });
      expect(await kanca?.({ tool_name: 'mcp__ofis-finans__fatura_toplu_gerekmez', tool_input: {} }, 'u2', { signal: ac.signal }))
        .toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } });
      expect(await kanca?.({ tool_name: 'mcp__ofis-finans__ozet', tool_input: {} }, 'u3', { signal: ac.signal })).toEqual({});
      expect(await options.canUseTool?.('mcp__ofis-finans__ozet', {}, {
        signal: ac.signal, toolUseID: 'u3', mcpServer: { name: 'ofis-finans', source: 'sdk' },
      })).toEqual({ behavior: 'allow' });
      const bekleyen = options.canUseTool?.('mcp__ofis-finans__odeme_sil', { id: '1' }, {
        signal: ac.signal, toolUseID: 'u1', mcpServer: { name: 'ofis-finans', source: 'sdk' },
      });
      await new Promise(r => setTimeout(r, 0));
      onayla?.(false);
      expect(await bekleyen).toMatchObject({ behavior: 'deny' });
      yield BASLANGIC;
      yield SONUC;
    },
  });
  const adaptor = new ClaudeAdaptor({ query, kalkan, calisanAyari: () => ({ mcpProfili: 'finans' }) });
  const tutamac = adaptor.baslat(kosu({ kalkan: false }), o => {
    olaylar.push(o);
    if (o.type === 'waiting_permission') onayla = izin => tutamac.onayCoz(o.reqId, izin);
  });
  expect(await tutamac.bitti).toMatchObject({ durum: 'tamam' });
  expect(olaylar).toContainEqual(expect.objectContaining({ type: 'waiting_permission', tur: 'silme.kalici' }));
});

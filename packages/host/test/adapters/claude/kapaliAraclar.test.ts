import * as claudeSdk from '@anthropic-ai/claude-agent-sdk';
import { expect, it } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { OLCULMEMIS_ARACLAR } from '../../../src/adapters/claude/profil.js';
import { kosu, sahteQuery } from './yardimci.js';

const ARAC_ADLARI = ['Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'];

it('ölçülmemiş araç listesi Faz 5.0 kapsamına eşittir', () => {
  expect(OLCULMEMIS_ARACLAR).toEqual(ARAC_ADLARI);
});

it.each(['tam', 'salt-okunur'] as const)('%s koşusunda ölçülmemiş araçları ve Artifact ayarını kapatır', async (erisim) => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({ query });
  await adaptor.baslat(kosu({ erisim }), () => undefined).bitti;
  const secenekler = query.mock.calls[0]?.[0].options;
  // Tarayıcısız koşuda claude-in-chrome savunma olarak önde engelli.
  expect(secenekler?.disallowedTools).toEqual(['mcp__claude-in-chrome', ...ARAC_ADLARI]);
  expect(secenekler?.settings.enableArtifact).toBe(false);
});

it('kapalı MCP ve Coolify search_docs engellerini korur', async () => {
  const { query } = sahteQuery();
  const adaptor = new ClaudeAdaptor({
    query,
    calisanAyari: () => ({ kapaliMcp: ['takvim'], coolifyPanel: 'ark', coolifyProje: 'site' }),
    mcpSunuculari: async () => ({ 'coolify-ofis': { command: '/node', args: ['/paket/index.js'], env: {} } }),
  });
  await adaptor.baslat(kosu(), () => undefined).bitti;
  expect(query.mock.calls[0]?.[0].options.disallowedTools).toEqual([
    'mcp__takvim', 'mcp__coolify-ofis__search_docs', 'mcp__claude-in-chrome', ...ARAC_ADLARI,
  ]);
});

it.skipIf(!Object.hasOwn(claudeSdk, 'BUILTIN_TOOL_NAMES'))('SDK araç adları kapatılan yedi aracı içerir', () => {
  expect(claudeSdk).toHaveProperty('BUILTIN_TOOL_NAMES', expect.arrayContaining(ARAC_ADLARI));
});

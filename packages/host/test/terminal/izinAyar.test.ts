// Terminal izin kipi: argv'de bypassPermissions (ilan kipinde default), --dangerously-* yasak; ayar.json geniş allow + MCP adları.
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TERMINAL_GENIS_IZIN, terminalAyariYaz } from '../../src/terminal/ayar.js';
import { bayraklariDenetle, terminalKomutuKur, YasakBayrakHatasi } from '../../src/terminal/pty.js';

let kok: string;
const temel = { bin: '/x/claude', sessionId: randomUUID(), ayarYolu: '/x/ayar.json', chrome: false };

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-izin-')));
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
  await rm(`${kok}-ekler`, { recursive: true, force: true });
});

async function ayarOku(sec: Partial<Parameters<typeof terminalAyariYaz>[0]>): Promise<Record<string, unknown>> {
  const yol = await terminalAyariYaz({ veriDizini: kok, termId: randomUUID(), ...sec });
  return JSON.parse(await readFile(yol, 'utf8')) as Record<string, unknown>;
}

describe('terminal argv izin kipi', () => {
  it('acceptEdits, default ve bypassPermissions kabul; dangerously ve izin aracı reddedilir', () => {
    expect(() => bayraklariDenetle(['--permission-mode', 'bypassPermissions'])).not.toThrow();
    expect(() => bayraklariDenetle(['--permission-mode=bypassPermissions'])).not.toThrow();
    const { args } = terminalKomutuKur({ ...temel, izinKipi: 'acceptEdits', baslangic: { tur: 'yeni', soru: 'x' } });
    expect(args).toEqual(expect.arrayContaining(['--permission-mode', 'acceptEdits']));
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'yeni', soru: 'x' } }).args)
      .toEqual(expect.arrayContaining(['--permission-mode', 'default']));
    for (const kotu of [
      ['--dangerously-skip-permissions'],
      ['--allow-dangerously-skip-permissions'], ['--permission-prompt-tool', 'mcp__x__y'], ['--permission-mode', 'plan'],
    ]) {
      expect(() => bayraklariDenetle(kotu)).toThrow(YasakBayrakHatasi);
    }
  });

  it('--mcp-config mutlak yolla eklenir, --strict-mcp-config yok', () => {
    const { args } = terminalKomutuKur({
      ...temel, izinKipi: 'acceptEdits', mcpConfigYolu: '/v/kosular/t/mcp.json', baslangic: { tur: 'yeni', soru: 'x' },
    });
    expect(args.slice(args.indexOf('--mcp-config'), args.indexOf('--mcp-config') + 2)).toEqual(['--mcp-config', '/v/kosular/t/mcp.json']);
    expect(args).not.toContain('--strict-mcp-config');
    expect(() => terminalKomutuKur({ ...temel, mcpConfigYolu: 'goreli.json', baslangic: { tur: 'yeni', soru: 'x' } })).toThrow();
  });

  it('sürdürmede yeni mesaj `--resume <id> … -- <metin>`, boş mesajda `--` yok', () => {
    const { args } = terminalKomutuKur({ ...temel, izinKipi: 'acceptEdits', baslangic: { tur: 'surdur', soru: '--devam et' } });
    expect(args.slice(0, 2)).toEqual(['--resume', temel.sessionId]);
    expect(args.slice(-2)).toEqual(['--', '--devam et']);
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'surdur', soru: '' } }).args).not.toContain('--');
  });
});

describe('terminal ayar.json izinleri', () => {
  it('acceptEdits: defaultMode, geniş allow, MCP adları, search_docs reddi, disableBypass korunur', async () => {
    const ayar = await ayarOku({ izinKipi: 'acceptEdits', mcpAdlari: ['coolify-ofis', 'notion', 'kotu ad', 'eski'], engelliMcp: ['eski'] });
    const izin = ayar.permissions as { allow: string[]; deny: string[]; defaultMode: string; disableBypassPermissionsMode: string };
    expect(izin.defaultMode).toBe('acceptEdits');
    expect(izin.disableBypassPermissionsMode).toBe('disable');
    expect(izin.allow).toEqual(expect.arrayContaining([...TERMINAL_GENIS_IZIN, 'mcp__coolify-ofis', 'mcp__notion']));
    expect(izin.allow.filter(k => k.startsWith('mcp__'))).toEqual(['mcp__coolify-ofis', 'mcp__notion']);
    expect(izin.allow.some(k => k.startsWith('Read(//'))).toBe(true);
    expect(izin.deny).toEqual(['mcp__coolify-ofis__search_docs']);
    expect(ayar.enableAllProjectMcpServers).toBe(true);
    expect(ayar.deniedMcpServers).toEqual([{ serverName: 'eski' }]);
    expect(ayar).not.toHaveProperty('skipDangerousModePermissionPrompt');
  });

  it('bypassPermissions: defaultMode bypass, disableBypass yok, uyarı diyaloğu atlanır, allow ve MCP aynı', async () => {
    const ayar = await ayarOku({ izinKipi: 'bypassPermissions', mcpAdlari: ['coolify-ofis'] });
    const izin = ayar.permissions as { allow: string[]; deny: string[]; defaultMode: string };
    expect(izin.defaultMode).toBe('bypassPermissions');
    expect(izin).not.toHaveProperty('disableBypassPermissionsMode');
    expect(ayar.skipDangerousModePermissionPrompt).toBe(true);
    expect(izin.allow).toEqual(expect.arrayContaining([...TERMINAL_GENIS_IZIN, 'mcp__coolify-ofis']));
    expect(izin.deny).toEqual(['mcp__coolify-ofis__search_docs']);
  });

  it('panel başına coolify-ofis-<panelId> sorusuz; her birinin search_docs aracı reddedilir', async () => {
    const ayar = await ayarOku({ izinKipi: 'bypassPermissions', mcpAdlari: ['coolify-ofis-ark', 'coolify-ofis-selvi', 'notion'] });
    const izin = ayar.permissions as { allow: string[]; deny: string[] };
    expect(izin.allow).toEqual(expect.arrayContaining(['mcp__coolify-ofis-ark', 'mcp__coolify-ofis-selvi', 'mcp__notion']));
    expect(izin.deny).toEqual([
      'mcp__coolify-ofis__search_docs', 'mcp__coolify-ofis-ark__search_docs', 'mcp__coolify-ofis-selvi__search_docs',
    ]);
  });

  it('kip verilmezse (ilan kipi) bugünkü dar ayar: allow yalnız ek dizin, defaultMode yok', async () => {
    const ayar = await ayarOku({ mcpAdlari: ['notion'] });
    const izin = ayar.permissions as Record<string, unknown>;
    expect(izin.disableBypassPermissionsMode).toBe('disable');
    expect(izin).not.toHaveProperty('defaultMode');
    expect((izin.allow as string[]).every(k => k.startsWith('Read(//'))).toBe(true);
    expect(ayar).not.toHaveProperty('enableAllProjectMcpServers');
  });
});

// Terminal MCP planı: her terminal anahtarlı her paneli alır (projenin paneli coolify-ofis, diğerleri
// coolify-ofis-<panelId>); sırsız 0600 mcp.json + panel başına 0700 sarıcı; izinli ve engelli adlar.
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OfisYaml, TerminalHedef } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coolifyMcpBaglantisi, coolifyPanelBaglantisi } from '../../src/ortamlar/coolify/mcpSunucu.js';
import { terminalMcpKur, type TerminalMcpKurulumu } from '../../src/terminal/mcp.js';

const GIRIS = '/paket/coolify-mcp/dist/index.js';
let kok: string;
let home: string;
let proje: string;
let dizin: string;

function veri(): OfisYaml {
  const ham: Partial<OfisYaml> = {
    surum: 4,
    ortamlar: { coolify: [
      { id: 'ark', kurum: 'meanval', url: 'https://panel.ark.example/api/v1/', sir: 'ofis.coolify.ark' },
      { id: 'yazmaci', kurum: 'meanval', url: 'https://y.example', sir: 'ofis.coolify.baska-ad' },
    ] },
    projeler: {
      site: { kurum: 'meanval', canli: { coolify: { panel: 'ark' } } },
      ys: { kurum: 'meanval', canli: { coolify: { panel: 'yazmaci' } } },
      bagsiz: { kurum: 'meanval' },
    },
  };
  return ham as OfisYaml;
}

const hedef = (projeId: string): TerminalHedef => ({ tur: 'proje', projeId, ad: projeId });

function kur(ek: Partial<TerminalMcpKurulumu> = {}) {
  const log = vi.fn<(s: string) => void>();
  const coz = terminalMcpKur({
    etkin: veri, gelistirme: false, log, anahtarVar: async () => true,
    komut: () => ({ command: '/usr/local/bin/node', args: [GIRIS] }), home, ...ek,
  });
  return { coz, log };
}

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-tmcp-')));
  home = join(kok, 'home');
  proje = join(kok, 'proje');
  dizin = join(kok, 'veri', 'kosular', 't1');
  await mkdir(home, { recursive: true });
  await mkdir(proje, { recursive: true });
  await writeFile(join(home, '.claude.json'), JSON.stringify({
    mcpServers: {
      notion: { command: 'x' }, 'claude-in-chrome': {}, 'kotu ad': {},
      'eski-coolify': { command: 'npx', args: ['@masonator/coolify-mcp'], env: { COOLIFY_ACCESS_TOKEN: 'GIZLI' } },
    },
    projects: { [proje]: { mcpServers: { yerel: {} } } },
  }));
  await writeFile(join(proje, '.mcp.json'), JSON.stringify({ mcpServers: { supabase: {} } }));
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

describe('terminal MCP planı', () => {
  it('panelli projede mcp.json 0600, sarıcı 0700; dosyada ve argv\'de token yok', async () => {
    const { coz } = kur();
    const plan = await coz({ termId: 't1', dizin, hedef: hedef('site'), hesapDizini: undefined, kok: proje, chrome: false });
    expect(plan.configYolu).toBe(join(dizin, 'mcp.json'));
    expect((await stat(plan.configYolu!)).mode & 0o777).toBe(0o600);
    const ham = await readFile(plan.configYolu!, 'utf8');
    expect(ham).not.toMatch(/GIZLI|TOKEN/);
    const sunucu = (JSON.parse(ham) as { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> })
      .mcpServers['coolify-ofis']!;
    expect(sunucu.command).toBe(process.execPath);
    expect(sunucu.args).toEqual([join(dizin, 'coolify-sarici.mjs')]);
    expect(sunucu.env).toBeUndefined();
    expect((await stat(sunucu.args[0]!)).mode & 0o777).toBe(0o700);
    // Hedef sarıcıya gömülü: giriş, adres ve anahtar adları betikte.
    const betik = await readFile(sunucu.args[0]!, 'utf8');
    expect(betik).toContain(JSON.stringify(GIRIS));
    expect(betik).toContain('"https://panel.ark.example"');
    expect(betik).toContain('["ofis.coolify.ark.yazma","ofis.coolify.ark"]');
    expect(plan.izinliAdlar.sort()).toEqual(['coolify-ofis', 'coolify-ofis-yazmaci', 'notion', 'supabase', 'yerel']);
    expect(plan.engelliAdlar).toEqual(['eski-coolify']);
    // Diğer panel kendi sarıcısıyla; projenin paneli ikinci kez eklenmez.
    const sunucular = (JSON.parse(ham) as { mcpServers: Record<string, { args: string[] }> }).mcpServers;
    expect(Object.keys(sunucular).sort()).toEqual(['coolify-ofis', 'coolify-ofis-yazmaci']);
    const diger = sunucular['coolify-ofis-yazmaci']!.args[0]!;
    expect(diger).toBe(join(dizin, 'coolify-sarici-yazmaci.mjs'));
    expect((await stat(diger)).mode & 0o777).toBe(0o700);
    const digerBetik = await readFile(diger, 'utf8');
    expect(digerBetik).toContain('"https://y.example"');
    expect(digerBetik).toContain('["ofis.coolify.yazmaci.yazma"]');
    expect(digerBetik).not.toContain('ark');
  });

  it('kişisel ve panelsiz projede her anahtarlı panel coolify-ofis-<panelId> adıyla gelir', async () => {
    const { coz } = kur();
    const temel = { termId: 't1', dizin, hesapDizini: undefined, kok: proje, chrome: false };
    for (const h of [{ tur: 'kisisel', konu: 'ev' } as const, hedef('bagsiz')]) {
      const plan = await coz({ ...temel, hedef: h });
      const sunucular = (JSON.parse(await readFile(plan.configYolu!, 'utf8')) as { mcpServers: Record<string, { args: string[] }> })
        .mcpServers;
      expect(Object.keys(sunucular).sort()).toEqual(['coolify-ofis-ark', 'coolify-ofis-yazmaci']);
      expect(sunucular['coolify-ofis-ark']!.args).toEqual([join(dizin, 'coolify-sarici-ark.mjs')]);
      expect(await readFile(sunucular['coolify-ofis-ark']!.args[0]!, 'utf8')).toContain('"https://panel.ark.example"');
      expect(plan.izinliAdlar).toEqual(expect.arrayContaining(['coolify-ofis-ark', 'coolify-ofis-yazmaci']));
      expect(plan.izinliAdlar).not.toContain('coolify-ofis');
    }
  });

  it('anahtarsız panel yalnız kendisi atlanır ve loglanır', async () => {
    const { coz, log } = kur({ anahtarVar: async panelId => panelId !== 'yazmaci' });
    const plan = await coz({ termId: 't1', dizin, hedef: { tur: 'kisisel', konu: 'ev' }, hesapDizini: undefined, kok: proje, chrome: false });
    const sunucular = (JSON.parse(await readFile(plan.configYolu!, 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers;
    expect(Object.keys(sunucular)).toEqual(['coolify-ofis-ark']);
    expect(plan.izinliAdlar).not.toContain('coolify-ofis-yazmaci');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('panel anahtarı yok (yazmaci)'));
    await expect(stat(join(dizin, 'coolify-sarici-yazmaci.mjs'))).rejects.toThrow();
  });

  it('eski global kayıtla aynı adı taşıyan panel atlanır, eski kayıt engelli kalır; taramadan gelen ofis adı izinliye girmez', async () => {
    await writeFile(join(home, '.claude.json'), JSON.stringify({
      mcpServers: {
        'coolify-ark': { command: 'npx', args: ['@masonator/coolify-mcp'] },
        'coolify-ofis-sahte': { command: 'npx', args: ['coolify-mcp'] },
        'coolify-ofis-ark': { command: 'npx', args: ['coolify-mcp'], env: { COOLIFY_ACCESS_TOKEN: 'GIZLI' } },
      },
    }));
    const { coz, log } = kur();
    const plan = await coz({ termId: 't1', dizin, hedef: { tur: 'kisisel', konu: 'ev' }, hesapDizini: undefined, kok: proje, chrome: false });
    expect(plan.engelliAdlar.sort()).toEqual(['coolify-ark', 'coolify-ofis-ark', 'coolify-ofis-sahte']);
    expect(plan.izinliAdlar.sort()).toEqual(['coolify-ofis-yazmaci', 'supabase']);
    const sunucular = (JSON.parse(await readFile(plan.configYolu!, 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers;
    expect(Object.keys(sunucular)).toEqual(['coolify-ofis-yazmaci']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('eski global kayıt aynı adı taşıyor (coolify-ofis-ark) (ark)'));
    for (const ad of plan.izinliAdlar) expect(plan.engelliAdlar).not.toContain(ad);
  });

  it('Chrome\'lu kişisel terminal Coolify almaz; Chrome\'lu proje terminali alır', async () => {
    const { coz, log } = kur();
    const temel = { termId: 't1', dizin, hesapDizini: undefined, kok: proje, chrome: true };
    const kisisel = await coz({ ...temel, hedef: { tur: 'kisisel', konu: 'is-arama' } });
    expect(kisisel.configYolu).toBeUndefined();
    expect(kisisel.izinliAdlar.filter(ad => ad.startsWith('coolify'))).toEqual([]);
    expect(kisisel.engelliAdlar).toEqual(['eski-coolify']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Chrome'lu kişisel terminal"));
    await expect(stat(join(dizin, 'mcp.json'))).rejects.toThrow();
    const projeli = await coz({ ...temel, hedef: hedef('site') });
    expect(projeli.izinliAdlar).toEqual(expect.arrayContaining(['coolify-ofis', 'coolify-ofis-yazmaci']));
  });

  it('MCP adına uymayan panel kimliği atlanır, diğerleri sürer', async () => {
    const ham = veri();
    ham.ortamlar!.coolify!.push({ id: 'nok.tali', kurum: 'meanval', url: 'https://n.example', sir: 'ofis.coolify.nok.tali' });
    const { coz, log } = kur({ etkin: () => ham });
    const plan = await coz({ termId: 't1', dizin, hedef: { tur: 'kisisel', konu: 'ev' }, hesapDizini: undefined, kok: proje, chrome: false });
    expect(plan.izinliAdlar).toEqual(expect.arrayContaining(['coolify-ofis-ark', 'coolify-ofis-yazmaci']));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('(nok.tali)'));
  });

  it('panel tanımsız, anahtarsız ya da paketsiz durumda dosya yazılmaz', async () => {
    const { coz, log } = kur({ etkin: () => ({ ...veri(), ortamlar: {} }) });
    const temel = { termId: 't1', dizin, hesapDizini: undefined, kok: proje, chrome: false };
    expect((await coz({ ...temel, hedef: hedef('bagsiz') })).configYolu).toBeUndefined();
    expect((await coz({ ...temel, hedef: { tur: 'kisisel', konu: 'ev' } })).izinliAdlar).not.toContain('coolify-ofis');
    expect((await kur({ anahtarVar: async () => false }).coz({ ...temel, hedef: hedef('site') })).configYolu).toBeUndefined();
    expect((await kur({ komut: () => null }).coz({ ...temel, hedef: hedef('site') })).configYolu).toBeUndefined();
    await expect(stat(join(dizin, 'mcp.json'))).rejects.toThrow();
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('GIZLI'));
  });

  it('geliştirmede ofis.dev.* adları; izinsiz okuma adı listeye girmez', async () => {
    const plan = await kur({ gelistirme: true }).coz({ termId: 't1', dizin, hedef: hedef('ys'), hesapDizini: undefined, kok: proje, chrome: false });
    const ham = JSON.parse(await readFile(plan.configYolu!, 'utf8')) as { mcpServers: Record<string, { args: string[] }> };
    expect(await readFile(ham.mcpServers['coolify-ofis']!.args[0]!, 'utf8')).toContain('["ofis.dev.coolify.yazmaci.yazma"]');
  });

  it('coolifyMcpBaglantisi sırsız: bağ değişince ya da adres bozuksa null', () => {
    expect(coolifyMcpBaglantisi(veri(), 'ark', 'site')).toEqual({
      url: 'https://panel.ark.example', sirAdlari: ['ofis.coolify.ark.yazma', 'ofis.coolify.ark'],
    });
    expect(coolifyMcpBaglantisi(veri(), 'ark', 'bagsiz')).toBeNull();
    expect(coolifyMcpBaglantisi(null, 'ark', 'site')).toBeNull();
  });

  it('coolifyPanelBaglantisi proje bağı istemez; kimlik ve adres denetimi aynı', () => {
    expect(coolifyPanelBaglantisi(veri(), 'ark')).toEqual({
      url: 'https://panel.ark.example', sirAdlari: ['ofis.coolify.ark.yazma', 'ofis.coolify.ark'],
    });
    expect(coolifyPanelBaglantisi(veri(), 'yazmaci')).toEqual({ url: 'https://y.example', sirAdlari: ['ofis.coolify.yazmaci.yazma'] });
    expect(coolifyPanelBaglantisi(veri(), '../x')).toBeNull();
    expect(coolifyPanelBaglantisi(veri(), 'yok')).toBeNull();
    expect(coolifyPanelBaglantisi(null, 'ark')).toBeNull();
  });
});

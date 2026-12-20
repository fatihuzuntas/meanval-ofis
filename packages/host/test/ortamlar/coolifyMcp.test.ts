// Proje bazlı Coolify MCP çözücüsü, eski global ad bulucu ve kalkan kapsamı (ağsız, gerçek Keychain yok).
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redact, type OfisYaml } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keychainOgeVarAsenkron, keychainSirOkuyucuAsenkron } from '../../src/baslat/keychain.js';
import { claudeAskKurallari } from '../../src/kalkan/desenler.js';
import { degerlendir } from '../../src/kalkan/karar.js';
import { eskiCoolifyMcpAdlari } from '../../src/ortamlar/coolify/eskiMcp.js';
import {
  coolifyAnahtarVarKur, coolifyMcpCozucuKur, coolifyTemelUrl, projeCoolifyPaneli, type CoolifyMcpKurulumu,
} from '../../src/ortamlar/coolify/mcpSunucu.js';
import { kosu } from '../adapters/claude/yardimci.js';

const YAZMA = 'SAHTE-yazma-7f3a';
const OKUMA = 'SAHTE-okuma-91bc';
const KOMUT = { command: '/usr/local/bin/node', args: ['/paket/coolify-mcp/dist/index.js'] };

function veri(ek: Partial<OfisYaml> = {}): OfisYaml {
  return {
    surum: 4,
    ortamlar: { coolify: [
      { id: 'ark', kurum: 'meanval', url: 'https://panel.ark.example/api/v1/', sir: 'ofis.coolify.ark' },
      { id: 'eski', kurum: 'meanval', url: 'https://eski.example', sir: 'ofis.coolify.eski.ro' },
      { id: 'baska', kurum: 'diger', url: 'https://baska.example', sir: 'ofis.coolify.baska' },
      { id: 'ark.v2', kurum: 'meanval', url: 'https://v2.example', sir: 'ofis.coolify.ark.v2' },
    ] },
    projeler: {
      site: { kurum: 'meanval', canli: { coolify: { panel: 'ark' } } },
      yabanci: { kurum: 'meanval', canli: { coolify: { panel: 'baska' } } },
      yok: { kurum: 'meanval', canli: { coolify: { panel: 'silinmis' } } },
      bagsiz: { kurum: 'meanval' },
      eskiProje: { kurum: 'meanval', canli: { coolify: { panel: 'eski' } } },
      dproje: { kurum: 'diger', canli: { coolify: { panel: 'baska' } } },
      noktali: { kurum: 'meanval', canli: { coolify: { panel: 'ark.v2' } } },
    },
    ...ek,
  } as OfisYaml;
}

function kur(sirlar: Record<string, string>, ek: Partial<CoolifyMcpKurulumu> = {}) {
  const log = vi.fn<(s: string) => void>();
  const sirOku = vi.fn(async (ad: string) => {
    const deger = sirlar[ad];
    if (deger === 'HATA') throw new Error('keychain kilitli');
    return deger ?? null;
  });
  const coz = coolifyMcpCozucuKur({ etkin: () => veri(), sirOku, log, komut: () => KOMUT, ...ek });
  return { coz, log, sirOku };
}

describe('projeCoolifyPaneli (canli.ts kuralı)', () => {
  it('yalnız aynı kurumdaki mevcut paneli döndürür', () => {
    expect(projeCoolifyPaneli(veri(), 'site')).toBe('ark');
    expect(projeCoolifyPaneli(veri(), 'yabanci')).toBeUndefined();
    expect(projeCoolifyPaneli(veri(), 'yok')).toBeUndefined();
    expect(projeCoolifyPaneli(veri(), 'bagsiz')).toBeUndefined();
    expect(projeCoolifyPaneli(veri(), '__proto__')).toBeUndefined();
    expect(projeCoolifyPaneli(veri(), null)).toBeUndefined();
    expect(projeCoolifyPaneli(null, 'site')).toBeUndefined();
  });
});

describe('coolifyMcpCozucuKur', () => {
  it('yazma sırrını öncelikler, URL origin olur; token yalnız env içinde, logda yok', async () => {
    const { coz, log, sirOku } = kur({ 'ofis.coolify.ark.yazma': YAZMA, 'ofis.coolify.ark': OKUMA });
    const sonuc = await coz('ark', 'site');
    expect(sonuc).toEqual({
      'coolify-ofis': {
        command: KOMUT.command, args: KOMUT.args,
        env: { COOLIFY_BASE_URL: 'https://panel.ark.example', COOLIFY_ACCESS_TOKEN: YAZMA },
      },
    });
    expect(sirOku.mock.calls.map(c => c[0])).toEqual(['ofis.coolify.ark.yazma']);
    expect(log).not.toHaveBeenCalled();
    // Token redaksiyon kaydına girer.
    expect(redact(`x ${YAZMA} y`)).not.toContain(YAZMA);
  });

  it('yazma sırrı yoksa okuma sırrına düşer (eski .ro referansı kanonik ada çözülür)', async () => {
    const { coz } = kur({ 'ofis.coolify.eski': OKUMA });
    expect((await coz('eski', 'eskiProje'))?.['coolify-ofis'].env.COOLIFY_ACCESS_TOKEN).toBe(OKUMA);
  });

  it('yazma okuması hata verirse loglanır ve okuma sırrına düşülür; ikisi de hata → null', async () => {
    const { coz, log } = kur({ 'ofis.coolify.ark.yazma': 'HATA', 'ofis.coolify.ark': OKUMA });
    expect((await coz('ark', 'site'))?.['coolify-ofis'].env.COOLIFY_ACCESS_TOKEN).toBe(OKUMA);
    expect(log.mock.calls.map(c => c[0]).join('\n')).toContain('yazma anahtarı okunamadı');
    const ikisi = kur({ 'ofis.coolify.ark.yazma': 'HATA', 'ofis.coolify.ark': 'HATA' });
    expect(await ikisi.coz('ark', 'site')).toBeNull();
    expect(ikisi.log.mock.calls.map(c => c[0]).join('\n')).toContain('okunamadı');
  });

  it('noktalı panel kimliği (YAML Kimlik) kabul edilir', async () => {
    const { coz } = kur({ 'ofis.coolify.ark.v2': OKUMA });
    expect((await coz('ark.v2', 'noktali'))?.['coolify-ofis'].env.COOLIFY_BASE_URL).toBe('https://v2.example');
  });

  it('güncel bağ sabit panelden farklıysa (bağ kaldırıldı / başka kurum / başka panel) enjeksiyon yok', async () => {
    const { coz, sirOku } = kur({ 'ofis.coolify.ark.yazma': YAZMA });
    expect(await coz('ark', 'bagsiz')).toBeNull();
    expect(await coz('baska', 'yabanci')).toBeNull();
    expect(await coz('ark', 'eskiProje')).toBeNull();
    expect(sirOku).not.toHaveBeenCalled();
  });

  it('silinmiş panel, eksik sır, geçersiz token ve paket yokluğunda null ve sırsız log', async () => {
    const { coz, log } = kur({ 'ofis.coolify.baska': 'bosluklu token' });
    expect(await coz('silinmis', 'yok')).toBeNull();
    expect(await coz('ark', 'site')).toBeNull();
    expect(await coz('baska', 'dproje')).toBeNull();
    expect(await coz('../kotu', 'site')).toBeNull();
    const paketsiz = kur({ 'ofis.coolify.ark.yazma': YAZMA }, { komut: () => null });
    expect(await paketsiz.coz('ark', 'site')).toBeNull();
    expect(paketsiz.sirOku).not.toHaveBeenCalled();
    const kayitlar = [...log.mock.calls, ...paketsiz.log.mock.calls].map(c => c[0]).join('\n');
    expect(kayitlar).toContain("MCP'siz");
    expect(kayitlar).not.toContain(YAZMA);
    expect(kayitlar).not.toContain('bosluklu');
  });

  it('sır okuyucu hata fırlatırsa null döner', async () => {
    const { coz } = kur({}, { sirOku: () => Promise.reject(new Error('keychain')) });
    expect(await coz('ark', 'site')).toBeNull();
  });

  it.each([
    ['https://panel.example', 'https://panel.example'],
    ['https://panel.example/api/v1', 'https://panel.example'],
    ['https://panel.example/alt/api/v1/', 'https://panel.example/alt'],
    ['http://localhost:8000/', 'http://localhost:8000'],
    ['https://k:p@panel.example', null],
    ['ftp://panel.example', null],
  ])('temel URL %s → %s', (ham, beklenen) => {
    expect(coolifyTemelUrl(ham)).toBe(beklenen);
  });
});

describe('eskiCoolifyMcpAdlari', () => {
  let dizin: string | undefined;
  afterEach(async () => {
    if (dizin !== undefined) await rm(dizin, { recursive: true, force: true });
    dizin = undefined;
  });

  it('kök mcpServers içinde coolify-mcp geçen adları bulur; proje kapsamı ve env değerleri yok sayılır', async () => {
    dizin = await mkdtemp(join(tmpdir(), 'eski-mcp-'));
    await writeFile(join(dizin, '.claude.json'), JSON.stringify({
      mcpServers: {
        'coolify-ark': { command: 'npx', args: ['-y', '@masonator/coolify-mcp@latest'], env: { COOLIFY_ACCESS_TOKEN: 'x' } },
        panelim: { command: '/opt/coolify-mcp/bin/sunucu' },
        'coolify-ofis': { command: 'npx', args: ['@masonator/coolify-mcp'] },
        'bosluk ad': { command: 'npx', args: ['@masonator/coolify-mcp'] },
        takvim: { command: 'npx', args: ['takvim-mcp'], env: { NOT: 'coolify-mcp' } },
      },
      projects: { '/x': { mcpServers: { 'coolify-proje': { command: 'npx', args: ['@masonator/coolify-mcp'] } } } },
    }));
    expect(await eskiCoolifyMcpAdlari(dizin)).toEqual(['coolify-ark', 'panelim']);
    // Varsayılan hesap: <home>/.claude.json
    expect(await eskiCoolifyMcpAdlari(undefined, dizin)).toEqual(['coolify-ark', 'panelim']);
  });

  it('dosya yoksa ya da bozuksa boş liste', async () => {
    dizin = await mkdtemp(join(tmpdir(), 'eski-mcp-'));
    expect(await eskiCoolifyMcpAdlari(dizin)).toEqual([]);
    await writeFile(join(dizin, '.claude.json'), '{bozuk');
    expect(await eskiCoolifyMcpAdlari(dizin)).toEqual([]);
  });
});

describe('kalkan kapsamı', () => {
  it('coolify-ofis araçları Coolify ask ve karar kurallarına düşer', () => {
    expect(claudeAskKurallari({})).toContain('mcp__coolify-ofis__*');
    const arac = (girdi: Record<string, unknown>) => ({
      ad: 'mcp__coolify-ofis__applications', girdi, mcpServer: { name: 'coolify-ofis', source: 'dynamic' },
    });
    expect(degerlendir(arac({ action: 'restart' }), kosu())?.tur).toBe('mcp.dis');
    expect(degerlendir(arac({ action: 'list' }), kosu())).toBeUndefined();
  });
});

describe('keychainSirOkuyucuAsenkron', () => {
  it('bulunamadı (44) → null, diğer hata → throw, geliştirmede ofis.dev ad alanı', async () => {
    const cagrilar: string[][] = [];
    const oku = (kod: number | null, cikti = '') => keychainSirOkuyucuAsenkron(true, async (args) => {
      cagrilar.push(args);
      return { kod, cikti };
    });
    expect(await oku(0, ' deger\n')('ofis.coolify.ark')).toBe('deger');
    expect(cagrilar[0]).toEqual(['find-generic-password', '-s', 'ofis.dev.coolify.ark', '-a', 'ofis', '-w']);
    expect(await oku(44)('ofis.coolify.ark')).toBeNull();
    await expect(oku(51)('ofis.coolify.ark')).rejects.toThrow('Keychain okunamadı');
    await expect(oku(null)('ofis.coolify.ark')).rejects.toThrow();
    expect(await oku(0, 'x')('baska.ad')).toBeNull();
  });
});

describe('panel anahtarı varlık denetimi (yetenek kapısı)', () => {
  it('üretim denetimi -w vermez (değer okunmaz): 0 → var, 44 → yok, diğer → throw', async () => {
    const cagrilar: string[][] = [];
    const varMi = (kod: number | null) => keychainOgeVarAsenkron(false, async (args) => {
      cagrilar.push(args);
      return { kod, cikti: 'öznitelikler' };
    });
    expect(await varMi(0)('ofis.coolify.ark.yazma')).toBe(true);
    expect(cagrilar[0]).toEqual(['find-generic-password', '-s', 'ofis.coolify.ark.yazma', '-a', 'ofis']);
    expect(await varMi(44)('ofis.coolify.ark')).toBe(false);
    await expect(varMi(51)('ofis.coolify.ark')).rejects.toThrow('Keychain okunamadı');
    expect(await varMi(0)('baska.ad')).toBe(false);
  });

  it('çözücüyle aynı sıra: yazma, yoksa izinli okuma; panel yoksa ya da hata → yok', async () => {
    const kur = (sirlar: Record<string, string>) => coolifyAnahtarVarKur({
      etkin: () => veri(), gelistirme: false,
      sirOku: async (ad) => { if (sirlar[ad] === 'HATA') throw new Error('kilitli'); return sirlar[ad] ?? null; },
    });
    expect(await kur({ 'ofis.coolify.ark.yazma': YAZMA })('ark')).toBe(true);
    expect(await kur({ 'ofis.coolify.ark': OKUMA })('ark')).toBe(true);
    expect(await kur({ 'ofis.coolify.eski': OKUMA })('eski')).toBe(true);
    expect(await kur({})('ark')).toBe(false);
    expect(await kur({ 'ofis.coolify.ark.yazma': 'HATA', 'ofis.coolify.ark': 'HATA' })('ark')).toBe(false);
    expect(await kur({ 'ofis.coolify.silinmis.yazma': YAZMA })('silinmis')).toBe(false);
  });
});


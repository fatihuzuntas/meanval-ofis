// M13 alt kapsam: Codex Blender profili (plan §6.4). Kalkanlı koşu `--ignore-user-config` taşımaya
// devam eder, yalnız tek Blender sunucusu eklenir; probe kaydı olmadan ya da profil değişince hazır değil.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { headlessArgumanlari, resumeArgumanlari } from '../../../src/adapters/codex/argumanlar.js';
import { CodexAdaptor } from '../../../src/adapters/codex/codexAdaptor.js';
import {
  blenderMcpArgumanlari, blenderProfilDurumu, blenderProfilOzeti, PROBE_OMRU_MS,
} from '../../../src/adapters/codex/mcpProfili.js';
import { blenderliOzellikYoklayici, blenderProfiliKur } from '../../../src/baslat/blenderProfili.js';
import { dbAc } from '../../../src/db.js';
import { migrationUygula } from '../../../src/migrations/index.js';
import { fixtureSatirlari, SAHTE_CODEX, senaryoYaz, tanim } from './yardimci.js';

const BLENDER = { komut: '/opt/homebrew/bin/uvx', argumanlar: ['blender-mcp'] };
const AN = 1_800_000_000_000;

describe('M13 Codex Blender profili', () => {
  it('yalnız Blender sunucusunu ekler; kalkan bayrağı kalır; Coolify/kabuk/araçsız reddedilir', () => {
    const mcp = blenderMcpArgumanlari(BLENDER);
    expect(mcp).toEqual(['-c', 'mcp_servers.blender.command="/opt/homebrew/bin/uvx"', '-c', 'mcp_servers.blender.args=["blender-mcp"]']);
    const a = headlessArgumanlari(tanim(), { mcpProfili: mcp });
    expect(a.slice(0, 8)).toEqual(['exec', '--json', '--skip-git-repo-check', '--ignore-user-config', ...mcp]);
    expect(resumeArgumanlari(tanim({ resumeSessionId: 'abc' }), { mcpProfili: mcp })).toContain('--ignore-user-config');
    expect(() => blenderMcpArgumanlari({ komut: '/x/coolify-mcp', argumanlar: [] })).toThrow();
    expect(() => blenderMcpArgumanlari({ komut: '/bin/sh', argumanlar: ['-c', 'blender'] })).toThrow();
    expect(() => blenderMcpArgumanlari({ komut: 'uvx', argumanlar: [] })).toThrow();
    expect(() => blenderMcpArgumanlari({ komut: '/u/uvx', argumanlar: ['coolify-mcp'] })).toThrow();
    expect(() => headlessArgumanlari(tanim(), { mcpProfili: ['-c', 'mcp_servers.coolify.command="/x"'] })).toThrow();
    expect(() => headlessArgumanlari(tanim(), { mcpProfili: ['--dangerous'] })).toThrow();
    expect(() => headlessArgumanlari(tanim({ erisim: 'aracsiz' }), { mcpProfili: mcp })).toThrow();
  });

  it('probe kaydı olmadan, bayat, araçsız ya da profil değişmişse hazır değil', () => {
    const probe = { profilOzeti: blenderProfilOzeti(BLENDER), zaman: AN, durum: 'basladi' as const, toolSayisi: 4 };
    expect(blenderProfilDurumu(undefined, null, AN)).toBe('yapilandirilmamis');
    expect(blenderProfilDurumu(BLENDER, null, AN)).toBe('baglanti_gerekli');
    expect(blenderProfilDurumu(BLENDER, probe, AN)).toBe('hazir');
    expect(blenderProfilDurumu(BLENDER, { ...probe, toolSayisi: 0 }, AN)).toBe('baglanti_gerekli');
    expect(blenderProfilDurumu(BLENDER, { ...probe, durum: 'zaman-asimi' }, AN)).toBe('baglanti_gerekli');
    expect(blenderProfilDurumu(BLENDER, probe, AN + PROBE_OMRU_MS + 1)).toBe('baglanti_gerekli');
    expect(blenderProfilDurumu({ ...BLENDER, argumanlar: ['blender-mcp', '--yeni'] }, probe, AN)).toBe('baglanti_gerekli');
  });

  it('yalnız Blender profilli çalışan ve "Yokla" sonrası argüman alır; el sıkışma araç çağırmaz', async () => {
    const db = dbAc(':memory:');
    migrationUygula(db);
    try {
      const veri = OfisYamlSemasi.parse({
        surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
        hesaplar: [{ id: 'codex-ana', saglayici: 'codex', home: 'varsayilan' }],
        calisanlar: [
          { id: 'uretici', oda: 'studyo', rol: '3B Üretici', saglayici: 'codex', hesap: 'codex-ana', mcpProfili: 'blender' },
          { id: 'kodcu', oda: 'studyo', rol: 'Kod', saglayici: 'codex', hesap: 'codex-ana' },
        ],
        odalar: [{ id: 'studyo', ad: 'Stüdyo' }],
        codex: { blenderMcp: BLENDER },
      });
      const elSikismalar: unknown[] = [];
      const profil = blenderProfiliKur({
        db, etkin: () => veri, log: () => undefined, saat: () => AN,
        elSikis: async (t) => { elSikismalar.push(t); return { durum: 'basladi', toolSayisi: 5, artikSurec: 0 }; },
      });
      expect(profil.argumanlar(tanim({ calisanId: 'uretici' }))).toBeNull();
      expect(elSikismalar).toHaveLength(0); // açılış/koşu probe başlatmaz
      const yoklayici = blenderliOzellikYoklayici(async () => null, profil, () => undefined);
      await yoklayici('claude');
      expect(elSikismalar).toHaveLength(0);
      await yoklayici('codex');
      expect(profil.durum()).toBe('hazir');
      expect(profil.argumanlar(tanim({ calisanId: 'uretici' }))).toEqual(blenderMcpArgumanlari(BLENDER));
      expect(profil.argumanlar(tanim({ calisanId: 'kodcu' }))).toBeNull();
    } finally {
      db.kapat();
    }
  });

  it('adaptör profili yalnız argv\'ye -c çifti olarak geçirir (sahte codex)', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'codex-blender-'));
    try {
      const proje = join(dizin, 'proje');
      await mkdir(proje);
      const argv = join(dizin, 'argv.json');
      const senaryo = await senaryoYaz(dizin, 'b', await fixtureSatirlari('02-dosya-duzenleme-kabuk.jsonl'));
      const gitKancaDizini = join(dizin, 'kanca');
      await mkdir(gitKancaDizini);
      await writeFile(join(gitKancaDizini, 'pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
      const a = new CodexAdaptor({
        bin: SAHTE_CODEX, kaynakOrtam: { PATH: process.env['PATH'] },
        ekOrtam: { SAHTE_SENARYO: senaryo, SAHTE_ARGV_DOSYASI: argv },
        kosuOrtami: t => ({ kanca: { OFIS_RUN_ID: t.runId, OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini } }),
        mcpProfili: () => blenderMcpArgumanlari(BLENDER),
      });
      expect(await a.baslat(tanim({ cwd: proje, ekDizinler: [] }), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
      const gercek = JSON.parse(await readFile(argv, 'utf8')) as string[];
      expect(gercek.slice(0, 8)).toEqual(['exec', '--json', '--skip-git-repo-check', '--ignore-user-config', ...blenderMcpArgumanlari(BLENDER)]);
      expect(gercek.join(' ')).not.toMatch(/coolify/i);
    } finally {
      await rm(dizin, { recursive: true, force: true });
    }
  });
});

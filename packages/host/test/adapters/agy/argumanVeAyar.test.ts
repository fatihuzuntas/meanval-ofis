import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KosuTanimi } from '@ofis/contracts';
import {
  AGY_KAPALI_KOMUTLAR,
  AGY_YETENEKLERI,
  PROJE_TALIMAT_SINIRI_BAYT,
  VARSAYILAN_KALKAN_ASK_KURALLARI,
  agyArgumanlari,
  agyGirdisi,
  askKuraliDogrula,
  oturumAyarDosyasiYaz,
  oturumAyarlariOlustur,
  projeTalimatiOku,
  promptHazirla,
  stdinSatiriOlustur,
  utf8Sinirla,
} from '../../../src/adapters/agy/index.js';

function tanim(ek: Partial<KosuTanimi> = {}): KosuTanimi {
  return {
    runId: 'run-agy-1',
    calisanId: 'calisan-1',
    hesapId: 'agy-ana',
    cwd: '/proje/kok',
    ekDizinler: ['/calisan/klasoru'],
    model: 'gemini-4-hydrogen-low',
    erisim: 'tam',
    kalkan: true,
    prompt: 'testleri çalıştır',
    ekTalimat: 'Ofis kuralı: kısa rapor yaz.',
    tavan: { maxTurns: 10, zamanAsimiDk: 5 },
    ...ek,
  };
}

let gecici: string;
beforeEach(async () => {
  gecici = await mkdtemp(join(tmpdir(), 'agy-ayar-test-'));
});
afterEach(async () => {
  await rm(gecici, { recursive: true, force: true });
});

describe('agy argüman kurucu ve tablo girdisi', () => {
  it('-p konumsal boş dizge ile stream-json ve mutlak/tekrarsız dizin bayraklarını kurar', () => {
    const args = agyArgumanlari(tanim({ ekDizinler: ['/proje/kok', '/calisan/klasoru'] }), {
      ayarDosyasi: '/tmp/s.json',
    });
    expect(args.slice(0, 6)).toEqual([
      '-p', '',
      '--output-format', 'stream-json',
      '--input-format', 'stream-json',
    ]);
    expect(args).toContain('--model');
    expect(args[args.indexOf('--model') + 1]).toBe('gemini-4-hydrogen-low');
    // cwd iki kez eklenmez.
    const addDirs = args.flatMap((v, i) => (v === '--add-dir' ? [args[i + 1]] : []));
    expect(addDirs).toEqual(['/proje/kok', '/calisan/klasoru']);
    expect(args).toContain('--print-timeout');
    expect(args[args.indexOf('--print-timeout') + 1]).toBe('0s');
    // Kalkanlı koşuda git kartı beklemesi için pay; asıl sınırı host'un duraklayan sayacı uygular.
    expect(args).toContain('--settings');
    expect(args[args.indexOf('--settings') + 1]).toBe('/tmp/s.json');
    // Prompt argv'ye asla girmez.
    expect(args.join(' ')).not.toContain('testleri çalıştır');
  });

  it('effort seçimi ilk koşuya ve devama --effort olarak aynen gider', () => {
    const t = tanim({ effort: 'max', resumeSessionId: 'eski-oturum' });
    for (const args of [agyGirdisi.headlessArgs(t), agyGirdisi.resumeArgs(t)]) {
      const sira = args.indexOf('--effort');
      expect(args.slice(sira, sira + 2)).toEqual(['--effort', 'max']);
    }
    expect(agyGirdisi.headlessArgs(tanim())).not.toContain('--effort');
  });

  it('resumeArgs --conversation ekler ve resumeSessionId yoksa fırlatır', () => {
    expect(() => agyGirdisi.resumeArgs(tanim())).toThrow();
    const args = agyGirdisi.resumeArgs(tanim({ resumeSessionId: '3e3e280b-a2c4-4add-827e-8c5f40d7ea90' }));
    expect(args.slice(-2)).toEqual(['--conversation', '3e3e280b-a2c4-4add-827e-8c5f40d7ea90']);
  });

  it('geçersiz model veya oturum kimliğini reddeder', () => {
    expect(() => agyArgumanlari(tanim({ model: '--kotu' }))).toThrow();
    expect(() => agyArgumanlari(tanim({ resumeSessionId: '--kotu bayrak' }))).toThrow();
    expect(agyGirdisi.homeEnv).toBeNull();
    expect(agyGirdisi.id).toBe('agy');
  });

  it('salt-okunur erişimde --mode plan ekler', () => {
    const args = agyArgumanlari(tanim({ erisim: 'salt-okunur' }));
    expect(args).toContain('--mode');
    expect(args[args.indexOf('--mode') + 1]).toBe('plan');
  });
  it('araçsız profili ilk koşuda ve resume sırasında reddeder', () => {
    const t = tanim({ erisim: 'aracsiz', resumeSessionId: 'oturum' });
    expect(() => agyGirdisi.headlessArgs(t)).toThrow('araçsız');
    expect(() => agyGirdisi.resumeArgs(t)).toThrow('araçsız');
  });
});

describe('agy oturumluk --settings ve yetenekler', () => {
  it('ayar dizinindeki sembolik bağı izlemez', async () => {
    const hedef = join(gecici, 'hedef');
    const bag = join(gecici, 'bag');
    await mkdir(hedef);
    await chmod(hedef, 0o755);
    await symlink(hedef, bag);
    const ayar = { permissions: { ask: [] } };
    await expect(oturumAyarDosyasiYaz(ayar, 'run-1', bag)).rejects.toThrow();
    expect(await readdir(hedef)).toEqual([]);
    expect((await stat(hedef)).mode & 0o777).toBe(0o755);
  });

  it('aynı ada denk gelen ayar dosyasını veya sembolik bağı açmaz', async () => {
    const hedef = join(gecici, 'hedef');
    await writeFile(hedef, 'hedef');
    const simdi = vi.spyOn(Date, 'now').mockReturnValue(1234);
    try {
      const yol = join(gecici, `agy-settings-run-1-${process.pid}-1234.json`);
      await symlink(hedef, yol);
      await expect(oturumAyarDosyasiYaz({ permissions: { ask: [] } }, 'run-1', gecici)).rejects.toThrow();
      expect(await readFile(hedef, 'utf8')).toBe('hedef');
    } finally {
      simdi.mockRestore();
    }
  });
  it('kapalı komutlar listesi S3 global deny komutlarını yetenekler içinde sunar', () => {
    expect(AGY_YETENEKLERI.kapaliKomutlar).toEqual(AGY_KAPALI_KOMUTLAR);
    for (const k of ['git push', 'git reset', 'git clean', 'git stash', 'git checkout --', 'rm -rf', 'sudo', 'ssh', 'scp']) {
      expect(AGY_YETENEKLERI.kapaliKomutlar).toContain(k);
    }
    expect(AGY_YETENEKLERI.kosuIciOnay).toBe(false);
    expect(AGY_YETENEKLERI.aracOlaylari).toBe(true);
    expect(AGY_YETENEKLERI.resume).toBe(true);
    expect(AGY_YETENEKLERI.usage).toBe(true);
    expect(AGY_YETENEKLERI.kotaYuzdesi).toBe(false);
    expect(AGY_YETENEKLERI.osSandbox).toBe(false);
  });

  it('S3 kural sözdizimi: sondaki * reddedilir, önek ve regex kabul edilir', () => {
    expect(askKuraliDogrula('command(git commit)')).toBe('command(git commit)');
    expect(askKuraliDogrula('command(regex:^hostname)')).toBe('command(regex:^hostname)');
    expect(askKuraliDogrula('mcp(coolify/deploy)')).toBe('mcp(coolify/deploy)');
    expect(() => askKuraliDogrula('command(echo*)')).toThrow();
    expect(() => askKuraliDogrula('command(git commit*)')).toThrow();
    expect(() => askKuraliDogrula('command(*)')).toThrow();
    expect(() => askKuraliDogrula('')).toThrow();
    // Varsayılan kuralların hepsi geçerli olmalı.
    for (const k of VARSAYILAN_KALKAN_ASK_KURALLARI) {
      expect(() => askKuraliDogrula(k)).not.toThrow();
    }
  });

  it('kalkan kapalıyken yalnız tam erişime MCP izni verir', () => {
    expect(oturumAyarlariOlustur({ kalkan: false, tamErisim: true })).toEqual({ permissions: { allow: ['mcp(*)'], ask: [] } });
    expect(oturumAyarlariOlustur({ kalkan: false })).toBeNull();
    expect(oturumAyarlariOlustur({ kalkan: false, tamErisim: false })).toBeNull();
  });

  it('kalkan açıkken yalnız ask içeren 0600 dosya yazar ve temizle() siler', async () => {
    const ayar = oturumAyarlariOlustur({ kalkan: true, ekAskKurallari: ['command(git commit)', 'command(git push)'] });
    expect(ayar).not.toBeNull();
    expect(ayar?.permissions).not.toHaveProperty('allow');
    // Tekrarlanan kural tekilleşir.
    expect(ayar?.permissions.ask.filter(k => k === 'command(git push)')).toHaveLength(1);
    expect(ayar?.permissions.ask).toContain('command(git commit)');

    const dosya = await oturumAyarDosyasiYaz(ayar!, 'run-1', gecici);
    const bilgi = await stat(dosya.yol);
    expect(bilgi.mode & 0o777).toBe(0o600);
    const icerik = JSON.parse(await readFile(dosya.yol, 'utf8')) as { permissions: { ask: string[] } };
    expect(icerik.permissions.ask).toContain('command(git commit)');
    await dosya.temizle();
    await expect(stat(dosya.yol)).rejects.toThrow();
    await dosya.temizle(); // ikinci çağrı güvenli
  });
});

describe('agy talimat ve stream-json stdin hazırlayıcı', () => {
  it('CLAUDE.md dosyasını okur, AGENTS.md dosyasını varsayılan olarak çift gömmez', async () => {
    await writeFile(join(gecici, 'CLAUDE.md'), 'CLAUDE-ISARET-42\n');
    await writeFile(join(gecici, 'AGENTS.md'), 'AGENTS-ISARET-99\n');

    const varsayilan = await projeTalimatiOku(gecici);
    expect(varsayilan).toContain('CLAUDE-ISARET-42');
    expect(varsayilan).not.toContain('AGENTS-ISARET-99');

    const ikisi = await projeTalimatiOku(gecici, { agentsMdGom: true });
    expect(ikisi).toContain('CLAUDE-ISARET-42');
    expect(ikisi).toContain('AGENTS-ISARET-99');
  });

  it('24 kB sınırında UTF-8 karakter bozmadan keser', async () => {
    const buyuk = 'Şığöüç '.repeat(6000);
    await writeFile(join(gecici, 'CLAUDE.md'), buyuk);
    const okunan = await projeTalimatiOku(gecici);
    expect(Buffer.byteLength(okunan, 'utf8')).toBeLessThanOrEqual(PROJE_TALIMAT_SINIRI_BAYT);
    expect(okunan).toContain('24 kB sınırında kesildi');
    expect(okunan).not.toContain('\uFFFD');

    const kisa = utf8Sinirla('merhaba', 100);
    expect(kisa).toEqual({ metin: 'merhaba', kesildi: false });
  });

  it('promptHazirla mutlak kök + ekTalimat + CLAUDE.md + görev birleştirir ve stream-json satırı üretir', () => {
    const metin = promptHazirla(tanim({ cwd: gecici }), '## Proje Talimatı (CLAUDE.md)\nKurallar');
    expect(metin).toContain(gecici);
    expect(metin).toContain('Ofis kuralı: kısa rapor yaz.');
    expect(metin).toContain('Kurallar');
    expect(metin).toContain('BypassSandbox');
    expect(metin).toContain('testleri çalıştır');

    const satir = stdinSatiriOlustur(metin);
    expect(satir.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(satir) as { event: string; message: { content: string } };
    expect(parsed.event).toBe('user');
    expect(parsed.message.content).toBe(metin);
  });
});

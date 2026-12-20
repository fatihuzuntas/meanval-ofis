import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodexAdaptor } from '../../../src/adapters/codex/codexAdaptor.js';
import { kotaOku, kotaYanitiniYorumla, surumAyikla } from '../../../src/adapters/codex/kota.js';
import { FIXTURE_DIZINI, SAHTE_APP_SERVER } from './yardimci.js';

vi.mock('node:child_process', async importOriginal => {
  const gercek = await importOriginal<typeof import('node:child_process')>();
  return { ...gercek, spawn: vi.fn(gercek.spawn) };
});

interface Adim { yontem: string; yanit: Record<string, unknown> }
async function kayit(ad: string): Promise<{ adimlar: Adim[] }> {
  return JSON.parse(await readFile(join(FIXTURE_DIZINI, ad), 'utf8')) as { adimlar: Adim[] };
}
async function okumaYaniti(ad: string): Promise<Record<string, unknown>> {
  const k = await kayit(ad);
  const y = k.adimlar.find(a => a.yontem === 'account/rateLimits/read')?.yanit;
  if (y === undefined) throw new Error('fixture okuma yanıtı yok');
  return y;
}
/** Yanıtın `result.rateLimits` alanını değiştirir. */
function degistir(y: Record<string, unknown>, ek: Record<string, unknown>): Record<string, unknown> {
  const sonuc = structuredClone(y) as { result: { rateLimits: Record<string, unknown> } };
  Object.assign(sonuc.result.rateLimits, ek);
  return sonuc;
}

describe('kota yanıtı yorumlama (S2b-a kaydı)', () => {
  it('09: pencere %100 ama kredi var → hazır ("limit dolu ≠ koşu yapılamaz"); null ikincil bilinmiyor', async () => {
    const d = kotaYanitiniYorumla('codex-ana', await okumaYaniti('09-kota-okuma-app-server.json'), '0.171.0');
    expect(d).toMatchObject({ hesapId: 'codex-ana', durum: 'hazir', kotaYuzdesi: 100, resetsAt: 1795342893, surum: '0.171.0' });
    expect(d.not).toContain('birincil %100 (7 gün)');
    expect(d.not).toContain('ikincil bilinmiyor');
    expect(d.not).toContain('kredi bakiyesinden');
  });

  it('pencere dolu ve kredi yok → limitli', async () => {
    const y = degistir(await okumaYaniti('09-kota-okuma-app-server.json'), { credits: { hasCredits: false, unlimited: false, balance: '0' } });
    expect(kotaYanitiniYorumla('codex-ana', y)).toMatchObject({ durum: 'limitli', kotaYuzdesi: 100 });
  });

  it('iki pencere de null → yüzde yok, "bilinmiyor" notu; boş pencere hazır', async () => {
    const y = degistir(await okumaYaniti('09-kota-okuma-app-server.json'), { primary: null, secondary: null, rateLimitReachedType: null });
    (y as { result: Record<string, unknown> }).result.ordinaryUsageAllowed = true;
    const d = kotaYanitiniYorumla('codex-ana', y);
    expect(d.durum).toBe('hazir');
    expect(d).not.toHaveProperty('kotaYuzdesi');
    expect(d.not).toBe('birincil bilinmiyor · ikincil bilinmiyor');
  });

  it('en dolu pencere seçilir; 5 saatlik pencere etiketi', async () => {
    const y = degistir(await okumaYaniti('09-kota-okuma-app-server.json'), {
      primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 10 },
      secondary: { usedPercent: 40.4, windowDurationMins: 10080, resetsAt: 20 },
      rateLimitReachedType: null,
    });
    (y as { result: Record<string, unknown> }).result.ordinaryUsageAllowed = true;
    const d = kotaYanitiniYorumla('codex-ana', y);
    expect(d).toMatchObject({ durum: 'hazir', kotaYuzdesi: 40.4, resetsAt: 20 });
    expect(d.not).toBe('birincil %12 (5 saat) · ikincil %40 (7 gün)');
    // Pencereler Claude adlarıyla (5s/7g etiketi), sıfırlanma ms; kredi bakiyesi sayıya çevrilir.
    expect(d.pencereler).toEqual([
      { ad: 'five_hour', kullanim: 0.12, sifirlanma: 10_000 },
      { ad: 'seven_day', kullanim: expect.closeTo(0.404), sifirlanma: 20_000 },
    ]);
    expect(d.kredi).toMatchObject({ sinirsiz: false });
    const kredili = kotaYanitiniYorumla('codex-ana', degistir(y, {
      credits: { hasCredits: true, unlimited: false, balance: '6899.85' },
      primary: { usedPercent: 5, windowDurationMins: 60, resetsAt: null }, secondary: null,
    }));
    expect(kredili.kredi).toMatchObject({ etkin: true, bakiye: 6899.85, kullanim: null, sinirsiz: false });
    const ekli = degistir(y, { spendControlReached: true });
    (ekli as { result: Record<string, unknown> }).result.rateLimitResetCredits = { availableCount: 2, credits: [] };
    expect(kotaYanitiniYorumla('codex-ana', ekli).kredi).toMatchObject({ harcamaSiniriDolu: true, ucretsizSifirlama: 2 });
    expect(kredili.pencereler).toEqual([{ ad: 'pencere_60dk', kullanim: 0.05, sifirlanma: null }]);
  });

  it('10: oturumsuz hesap → oturumYok; tanınmayan yanıt → bilinmiyor', async () => {
    const y = (await kayit('10-kota-okuma-oturumsuz-hata.json')).adimlar[1]?.yanit;
    expect(kotaYanitiniYorumla('codex-2', y)).toMatchObject({ durum: 'oturumYok' });
    expect(kotaYanitiniYorumla('codex-2', { id: 2, result: { x: 1 } })).toMatchObject({ durum: 'bilinmiyor' });
    expect(kotaYanitiniYorumla('codex-2', { id: 2, error: { code: -1, message: 'iç hata' } })).toMatchObject({ durum: 'bilinmiyor' });
  });

  it('sürüm initialize userAgent’ından ayıklanır', async () => {
    const ilk = (await kayit('09-kota-okuma-app-server.json')).adimlar[0]?.yanit;
    expect(surumAyikla(ilk)).toBe('0.171.0');
    expect(surumAyikla({ result: {} })).toBeUndefined();
  });
});

describe('kota okuma süreci (sahte app-server)', () => {
  let dizin: string;
  let bin: string;
  let gunluk: string;
  beforeEach(async () => {
    dizin = await mkdtemp(join(tmpdir(), 'codex-kota-'));
    bin = join(dizin, 'codex');
    gunluk = join(dizin, 'gunluk.json');
    await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${SAHTE_APP_SERVER}" "$@"\n`);
    await chmod(bin, 0o755);
  });
  afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

  const ortam = (kayitAdi: string, ek: NodeJS.ProcessEnv = {}) => ({
    kaynakOrtam: { PATH: process.env['PATH'] },
    ekOrtam: { SAHTE_KOTA_KAYDI: join(FIXTURE_DIZINI, kayitAdi), SAHTE_KOTA_GUNLUGU: gunluk, ...ek },
  });
  async function gunlukOku(): Promise<{ pid: number; argv: string[]; codexHome: string | null; yontemler: string[] }> {
    return JSON.parse(await readFile(gunluk, 'utf8')) as { pid: number; argv: string[]; codexHome: string | null; yontemler: string[] };
  }
  function canliMi(pid: number): boolean {
    try { process.kill(pid, 0); return true; } catch { return false; }
  }

  it('yokla: initialize → initialized → rateLimits/read; prompt/turn yok; CODEX_HOME hesaba göre; süreç kapanır', async () => {
    const home = join(dizin, 'home-2');
    const adaptor = new CodexAdaptor({ bin, hesapHome: id => (id === 'codex-2' ? home : null), ...ortam('09-kota-okuma-app-server.json') });
    const d = await adaptor.yokla('codex-2');
    expect(d).toMatchObject({ hesapId: 'codex-2', durum: 'hazir', kotaYuzdesi: 100, surum: '0.171.0' });
    const g = await gunlukOku();
    expect(g.argv).toEqual(['app-server']);
    expect(g.yontemler).toEqual(['initialize', 'initialized', 'account/rateLimits/read']);
    expect(g.codexHome).toBe(home);
    expect(canliMi(g.pid)).toBe(false);
  });

  it('varsayılan hesapta CODEX_HOME verilmez; oturumsuz kayıt → oturumYok', async () => {
    const adaptor = new CodexAdaptor({ bin, ...ortam('10-kota-okuma-oturumsuz-hata.json') });
    expect(await adaptor.yokla('codex-ana')).toMatchObject({ durum: 'oturumYok' });
    expect((await gunlukOku()).codexHome).toBeNull();
  });

  it('yanıt gelmezse zaman aşımında "bilinmiyor" döner ve süreci öldürür', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const zamanAsimiMs = 300;
    const sonuc = kotaOku('codex-ana', { bin, zamanAsimiMs, ...ortam('09-kota-okuma-app-server.json', {
      SAHTE_KOTA_MOD: 'sessiz',
    }) });
    const cocuk: ChildProcess | undefined = vi.mocked(spawn).mock.results.at(-1)?.value;
    const cikti = cocuk?.stdout ? createInterface({ input: cocuk.stdout }) : undefined;
    try {
      if (!cikti) throw new Error('Sahte app-server taşıyıcısı açılmadı');
      const [veri]: unknown[] = await Promise.race([
        once(cikti, 'line', { signal: AbortSignal.timeout(4000) }),
        sonuc.then(() => { throw new Error('app-server initialize almadan kapandı'); }),
      ]);
      expect(String(veri)).toContain('sahte/initializeAlindi');
      await vi.advanceTimersByTimeAsync(zamanAsimiMs);
      expect(await sonuc).toMatchObject({ durum: 'bilinmiyor', not: 'kota okuma zaman aşımı' });
      const g = await gunlukOku();
      expect(g.yontemler).toEqual(['initialize']);
      expect(canliMi(g.pid)).toBe(false);
    } finally {
      cikti?.close();
      vi.useRealTimers();
      if (cocuk?.pid !== undefined && canliMi(cocuk.pid)) cocuk.kill();
    }
  });

  it('ikili yoksa kurulumYok', async () => {
    expect(await kotaOku('codex-ana', { bin: join(dizin, 'yok', 'codex') })).toMatchObject({ durum: 'kurulumYok' });
  });
});

// M13 alt kapsam: koşu başına isteğe bağlı git worktree (varsayılan kapalı). Gerçek yerel git, ağ yok.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, type EylemOnerisi, type KosuTanimi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { worktreeIstendiMi, worktreeKancalariKur } from '../../src/baslat/worktree.js';

const dizinler: string[] = [];
afterEach(async () => {
  while (dizinler.length > 0) await rm(dizinler.pop() ?? '', { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('/usr/bin/git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
    { cwd, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
}

function veri(worktree: boolean | undefined) {
  return OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [{ id: 'h', saglayici: 'claude', home: 'varsayilan' }],
    odalar: [{ id: 'oda', ad: 'Oda' }],
    calisanlar: [{ id: 'kodcu', oda: 'oda', rol: 'Kod', saglayici: 'claude', hesap: 'h', ...(worktree === undefined ? {} : { worktree }) }],
  });
}

function tanim(cwd: string, ek: Partial<KosuTanimi> = {}): KosuTanimi {
  return {
    runId: 'run-wt-1', calisanId: 'kodcu', hesapId: 'h', cwd, ekDizinler: [], model: 'sonnet', erisim: 'tam', kalkan: true,
    prompt: 'p', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 }, ...ek,
  };
}

async function kur(worktree: boolean | undefined, depo = true) {
  const kok = realpathSync(await mkdtemp(join(tmpdir(), 'ofis-wt-')));
  dizinler.push(kok);
  const proje = join(kok, 'proje');
  await mkdir(proje);
  if (depo) {
    git(proje, 'init', '-q', '-b', 'main');
    await writeFile(join(proje, 'a.txt'), 'bir\n');
    git(proje, 'add', 'a.txt');
    git(proje, 'commit', '-q', '-m', 'ilk');
  }
  const kartlar: Array<{ runId: string; oneri: EylemOnerisi }> = [];
  const olaylar: Array<Record<string, unknown>> = [];
  const gorulenCwd: string[] = [];
  const kancalar = worktreeKancalariKur({
    etkin: () => veri(worktree), veriDizini: join(kok, 'veri'), log: () => undefined,
    yazici: { yaz: (o) => { olaylar.push(o as Record<string, unknown>); return 1; } },
    kart: async (runId, oneri) => { kartlar.push({ runId, oneri }); },
  }, { once: async (t) => { gorulenCwd.push(t.cwd); return undefined; }, sonra: async () => undefined });
  return { kok, proje, kancalar, kartlar, olaylar, gorulenCwd };
}

describe('M13 koşu worktree', () => {
  it('varsayılan kapalı: cwd değişmez, kart yok', async () => {
    const k = await kur(undefined);
    const t = tanim(k.proje);
    await k.kancalar.once?.(t);
    await k.kancalar.sonra?.(t, { durum: 'tamam', rapor: '', cikisKodu: 0, reddedilenler: [] });
    expect(t.cwd).toBe(k.proje);
    expect(k.kartlar).toEqual([]);
    expect(worktreeIstendiMi(veri(true), tanim(k.proje, { erisim: 'salt-okunur' }))).toBe(false);
  });

  it('açıkken koşu worktree\'de çalışır, ana depo dokunulmaz, sonunda kart açılır', async () => {
    const k = await kur(true);
    const t = tanim(k.proje);
    await k.kancalar.once?.(t);
    const wt = join(k.kok, 'veri', 'worktree', 'run-wt-1');
    expect(t.cwd).toBe(realpathSync(wt));
    expect(k.gorulenCwd).toEqual([realpathSync(wt)]);
    await writeFile(join(wt, 'b.txt'), 'yeni\n');
    await k.kancalar.sonra?.(t, { durum: 'tamam', rapor: '', cikisKodu: 0, reddedilenler: [] });
    expect(existsSync(join(k.proje, 'b.txt'))).toBe(false);
    expect(git(k.proje, 'status', '--porcelain')).toBe('');
    expect(git(k.proje, 'branch', '--list', 'ofis/kosu-run-wt-1')).toContain('ofis/kosu-run-wt-1');
    expect(k.kartlar).toEqual([{ runId: 'run-wt-1', oneri: { tur: 'bilgi', neden: expect.stringContaining('1 değişen dosya, 0 yeni commit') } }]);
    expect(k.olaylar[0]).toMatchObject({ type: 'worktree.hazir', dal: 'ofis/kosu-run-wt-1', degisenDosya: 1, yeniCommit: 0 });
    expect(existsSync(wt)).toBe(true); // otomatik silme yok
  });

  it('açıkken depo değilse koşu başlamaz (ana klasöre sessiz düşüş yok)', async () => {
    const k = await kur(true, false);
    const t = tanim(k.proje);
    await expect(k.kancalar.once?.(t)).rejects.toThrow(/Worktree/);
    expect(k.gorulenCwd).toEqual([]);
    expect(t.cwd).toBe(k.proje);
  });
});

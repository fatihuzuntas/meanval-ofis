import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { anlikGoruntuAl, degisiklikOzeti } from '../../src/git/anlikGoruntu.js';
import { DepoBekcisi, HostGitYasakHatasi } from '../../src/git/bekci.js';
import { betikYaz, commitAt, depoKur, git, kumKur, temelOrtam } from './yardimci.js';

// Gerçek git + kanca alt süreçleri; paralel dosyalar altında yavaşlayabilir.
vi.setConfig({ testTimeout: 30_000 });

const kum = kumKur('ofis-anlik-');
afterAll(() => rmSync(kum.kok, { recursive: true, force: true }));
const env = temelOrtam(kum);

describe('koşu öncesi anlık görüntü (§7.7)', () => {
  it('git\'siz proje: gitVar false', async () => {
    const d = join(kum.kok, 'gitsiz');
    mkdirSync(d, { recursive: true });
    expect(await anlikGoruntuAl(d)).toEqual({ gitVar: false });
  });

  it('commit\'siz depo: preHead null', async () => {
    const d = depoKur(kum, 'bos', env);
    expect(await anlikGoruntuAl(d)).toEqual({ gitVar: true, preHead: null, preStash: null });
  });

  it('temiz ağaç: yalnız HEAD; kirli ağaç: stash nesnesi, ağaç ve stash listesi değişmez', async () => {
    const d = depoKur(kum, 'kirli', env);
    const head = commitAt(d, 'a.txt', 'feat: ilk', env);
    expect(await anlikGoruntuAl(d)).toEqual({ gitVar: true, preHead: head, preStash: null });
    writeFileSync(join(d, 'a.txt'), 'degisti\n');
    const once = git(d, ['status', '--porcelain'], env);
    const g = await anlikGoruntuAl(d);
    expect(g).toMatchObject({ gitVar: true, preHead: head, preStash: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(git(d, ['status', '--porcelain'], env)).toBe(once);
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('degisti\n');
    expect(git(d, ['stash', 'list'], env)).toBe('');
    if (g.gitVar && g.preStash) expect(git(d, ['show', `${g.preStash}:a.txt`], env)).toBe('degisti\n');
    expect(await degisiklikOzeti(d, head)).toMatch(/a\.txt/);
  });

  it('depo filtre/fsmonitor tuzağı anlık görüntüde çalışmaz', async () => {
    const d = depoKur(kum, 'tuzak', env);
    const iz = join(kum.kok, 'anlik-iz.txt');
    writeFileSync(join(d, '.gitattributes'), '*.txt filter=t\n');
    commitAt(d, 'a.txt', 'feat: ilk', env);
    betikYaz(join(kum.kok, 'f.sh'), `echo filtre >> "${iz}"\ncat`);
    betikYaz(join(kum.kok, 'fsm.sh'), `echo fsm >> "${iz}"\nprintf '\\0'`);
    git(d, ['config', 'filter.t.clean', join(kum.kok, 'f.sh')], env);
    git(d, ['config', 'filter.t.required', 'true'], env);
    git(d, ['config', 'core.fsmonitor', join(kum.kok, 'fsm.sh')], env);
    writeFileSync(join(d, 'a.txt'), 'kirli\n');
    const g = await anlikGoruntuAl(d);
    expect(g.gitVar && g.preStash !== null).toBe(true);
    expect(existsSync(iz)).toBe(false);
  });

  it('koşu sürerken host anlık görüntü almaz', async () => {
    const d = depoKur(kum, 'mesgul', env);
    const b = new DepoBekcisi();
    b.kosuBasladi(join(d, '.'), 'k1');
    await expect(anlikGoruntuAl(d, b)).rejects.toBeInstanceOf(HostGitYasakHatasi);
    b.kosuBitti(d, 'k1');
    expect(b.mesgulMu(d)).toBe(false);
    await expect(degisiklikOzeti(d, 'x'.repeat(40))).rejects.toThrow('Geçersiz preHead');
  });
});

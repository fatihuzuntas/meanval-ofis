import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitConfigOriginOku, klasorleriTara } from '../../src/netlestirme/klasorTara.js';

let kok: string;
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'nl-klasor-')); });
afterEach(async () => { await rm(kok, { recursive: true, force: true }); });

describe('netleştirme klasör taraması', () => {
  it('.git/config origin ve worktree (.git dosya + commondir) çözer, gizli dizini atlar', async () => {
    // Ana repo
    const ana = join(kok, 'uygulama');
    await mkdir(join(ana, '.git', 'worktrees', 'wt1'), { recursive: true });
    await writeFile(join(ana, '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:Acme/Uygulama.git\n');
    await writeFile(join(ana, '.git', 'worktrees', 'wt1', 'commondir'), '../..\n');

    // Worktree
    const wt = join(kok, 'uygulama-wt');
    await mkdir(wt, { recursive: true });
    await writeFile(join(wt, '.git'), `gitdir: ${join(ana, '.git', 'worktrees', 'wt1')}\n`);

    // Git'siz klasör ve gizli klasör
    await mkdir(join(kok, 'notlar'), { recursive: true });
    await mkdir(join(kok, '.gizli'), { recursive: true });

    const sonuc = klasorleriTara(kok);
    expect(sonuc.map((s) => s.ad)).toEqual(['notlar', 'uygulama', 'uygulama-wt']);
    expect(sonuc.find((s) => s.ad === 'uygulama')).toMatchObject({
      originRepo: 'acme/uygulama', worktreeMi: false, anaKlasorYolu: null,
    });
    expect(sonuc.find((s) => s.ad === 'uygulama-wt')).toMatchObject({
      originRepo: 'acme/uygulama', worktreeMi: true, anaKlasorYolu: ana,
    });
    expect(sonuc.find((s) => s.ad === 'notlar')).toMatchObject({ originRepo: null, worktreeMi: false });
  });

  it('azami dizin sınırına uyar ve olmayan kökte boş döner', async () => {
    for (let i = 0; i < 5; i += 1) await mkdir(join(kok, `p${i}`));
    expect(klasorleriTara(kok, 3)).toHaveLength(3);
    expect(klasorleriTara(join(kok, 'olmayan'))).toEqual([]);
  });

  it('gitConfigOriginOku HTTPS ve SSH adreslerini normalize eder', () => {
    expect(gitConfigOriginOku('[remote "origin"]\n  url = https://github.com/Kullanici/Demo.git\n')).toBe('kullanici/demo');
    expect(gitConfigOriginOku('[remote "upstream"]\n  url = https://github.com/a/b\n')).toBeNull();
  });
});

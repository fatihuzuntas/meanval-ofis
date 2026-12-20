// Koşu öncesi anlık görüntü (plan §7.7): `rev-parse HEAD` ve kirli ağaçta `stash create`;
// çalışma ağacı değişmez, tarama profiliyle depo programı çalışmaz.
import type { AnlikGoruntu } from '@ofis/contracts';
import { AnlikGoruntuSemasi } from '@ofis/contracts';
import type { DepoBekcisi } from './bekci.js';
import { taramaGit } from './profil.js';

// Global config kapalı: stash nesnesinin kimliği sabit (otomatik kimlik tespiti başarısız olmasın).
const STASH_KIMLIGI = {
  GIT_AUTHOR_NAME: 'Meanval Ofis', GIT_AUTHOR_EMAIL: 'ofis@localhost.invalid',
  GIT_COMMITTER_NAME: 'Meanval Ofis', GIT_COMMITTER_EMAIL: 'ofis@localhost.invalid',
};

/** Proje git deposu değilse `{ gitVar: false }` (kart "geri alma yok" uyarısı taşır). */
export async function anlikGoruntuAl(depo: string, bekci?: DepoBekcisi): Promise<AnlikGoruntu> {
  bekci?.dogrula(depo);
  const kok = await taramaGit(depo, ['rev-parse', '--is-inside-work-tree']);
  if (kok.kod !== 0 || kok.stdout.trim() !== 'true') return { gitVar: false };
  const head = await taramaGit(depo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  const preHead = head.kod === 0 ? head.stdout.trim() : null;
  let preStash: string | null = null;
  if (preHead !== null) {
    const durum = await taramaGit(depo, ['status', '--porcelain', '--untracked-files=no']);
    if (durum.kod !== 0) throw new Error(`git status başarısız (${durum.kod})`);
    if (durum.stdout.trim() !== '') {
      const stash = await taramaGit(depo, ['stash', 'create'], STASH_KIMLIGI);
      if (stash.kod !== 0) throw new Error(`git stash create başarısız (${stash.kod})`);
      preStash = stash.stdout.trim() || null;
    }
  }
  return AnlikGoruntuSemasi.parse({ gitVar: true, preHead, preStash });
}

/** Görev kartı için `git diff --stat <preHead>` (anlık görüntüden bu yana). */
export async function degisiklikOzeti(depo: string, preHead: string, bekci?: DepoBekcisi): Promise<string> {
  bekci?.dogrula(depo);
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(preHead)) throw new Error('Geçersiz preHead');
  const c = await taramaGit(depo, ['diff', '--stat', preHead, '--']);
  if (c.kod !== 0) throw new Error(`git diff başarısız (${c.kod})`);
  return c.stdout;
}

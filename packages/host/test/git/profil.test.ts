import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  PRE_PUSH_UYARISI,
  pushArgumanlari,
  pushOnKontrol,
  pushOrtami,
  taramaAltKomutArgumanlari,
  taramaArgumanlari,
  taramaGit,
  taramaOrtami,
} from '../../src/git/profil.js';
import { betikYaz, depoKur, git, kumKur, temelOrtam } from './yardimci.js';

// Gerçek git + kanca alt süreçleri; paralel dosyalar altında yavaşlayabilir.
vi.setConfig({ testTimeout: 30_000 });

const kum = kumKur('ofis-profil-');
afterAll(() => rmSync(kum.kok, { recursive: true, force: true }));
const env = temelOrtam(kum);

describe('tarama profili — depo kaynaklı program çalışmaz (S4 vaka 4)', () => {
  const depo = depoKur(kum, 'tuzakli', env);
  const tuzak = join(kum.kok, 'tuzaklar');
  const iz = join(kum.kok, 'tuzak-iz.txt');
  const t = (ad: string, govde: string): string => {
    const yol = join(tuzak, ad);
    betikYaz(yol, `echo "${ad}" >> "${iz}"\n${govde}`);
    return yol;
  };
  writeFileSync(join(depo, '.gitattributes'), '*.txt filter=tuzak\n*.proc filter=tuzakproc\n*.gizli filter=gizli.filtre\n*.bin diff=tuzakdiff\n*.cmd diff=tuzakcmd\n');
  for (const [d, v] of [['dosya.txt', 'a'], ['islem.proc', 'p'], ['s.gizli', 'g'], ['veri.bin', 'b'], ['k.cmd', 'c']]) {
    writeFileSync(join(depo, d as string), `${v} 1\n`);
  }
  const dahil = join(depo, 'gizli.gitconfig');
  writeFileSync(dahil, `[filter "gizli.filtre"]\n  clean = ${t('filter-gizli', 'cat')}\n  required = true\n`);
  git(depo, ['add', '.'], env);
  git(depo, ['commit', '-q', '-m', 'ilk commit'], env);
  const ayarlar: [string, string][] = [
    ['core.fsmonitor', t('fsmonitor', "printf '\\0'")],
    ['core.hooksPath', join(tuzak, 'hooks')],
    ['filter.tuzak.clean', t('filter-clean', 'cat')],
    ['filter.tuzak.smudge', t('filter-smudge', 'cat')],
    ['filter.tuzak.required', 'true'],
    ['filter.tuzakproc.process', t('filter-process', 'exit 1')],
    ['filter.tuzakproc.required', 'true'],
    ['diff.external', t('diff-external', 'exit 0')],
    ['diff.tuzakdiff.textconv', t('diff-textconv', 'cat "$1"')],
    ['diff.tuzakcmd.command', t('diff-driver', 'exit 0')],
    ['core.pager', t('pager', 'cat')],
    ['credential.helper', t('credential', 'exit 0')],
    ['core.sshCommand', t('ssh', 'exit 1')],
    ['log.showSignature', 'true'],
    ['gpg.program', t('gpg', 'exit 1')],
    ['include.path', dahil],
  ];
  betikYaz(join(tuzak, 'hooks', 'post-checkout'), `echo hook >> "${iz}"`);
  for (const [a, d] of ayarlar) git(depo, ['config', a, d], env);
  for (const d of ['dosya.txt', 'islem.proc', 's.gizli', 'veri.bin', 'k.cmd']) appendFileSync(join(depo, d), 'iki\n');

  it('ortam GIT_* mirasını atar; global/sistem config kapalı', () => {
    const o = taramaOrtami({ PATH: '/bin', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_DIR: '/x', GIT_EXTERNAL_DIFF: '/x' });
    expect(o).toMatchObject({ PATH: '/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' });
    for (const k of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_DIR', 'GIT_EXTERNAL_DIFF']) expect(o).not.toHaveProperty(k);
    expect(taramaAltKomutArgumanlari('log')).toEqual(['--no-ext-diff', '--no-textconv']);
    expect(taramaAltKomutArgumanlari('status')).toEqual([]);
  });

  it('kanıt: statik bayraklar özel filter sürücüsünü kaçırır', async () => {
    rmSync(iz, { force: true });
    try {
      execFileSync('git', [...(await taramaArgumanlari()), '-C', depo, 'diff', '--no-ext-diff', '--no-textconv', '--stat'], {
        env: taramaOrtami(), stdio: 'ignore',
      });
    } catch {
      // required filtre hatası beklenebilir
    }
    expect(readFileSync(iz, 'utf8')).toMatch(/filter-/);
  });

  it('dinamik sıfırlama: include.path dahil tüm sürücüler sıfırlanır, hiçbir tuzak çalışmaz', async () => {
    const args = await taramaArgumanlari(depo);
    for (const a of ['filter.tuzak.clean=', 'filter.gizli.filtre.clean=', 'filter.tuzakproc.required=false', 'diff.tuzakcmd.command=']) {
      expect(args).toContain(a);
    }
    rmSync(iz, { force: true });
    expect((await taramaGit(depo, ['status', '--porcelain'])).stdout).toMatch(/dosya\.txt/);
    expect((await taramaGit(depo, ['diff', '--stat'])).stdout).toMatch(/veri\.bin/);
    expect((await taramaGit(depo, ['log', '-p', '-n', '1'])).stdout).toMatch(/ilk commit/);
    expect((await taramaGit(depo, ['rev-parse', 'HEAD'])).stdout.trim()).toMatch(/^[0-9a-f]{40}$/);
    expect((await taramaGit(depo, ['stash', 'create'], { GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@b.invalid' })).kod).toBe(0);
    const sonra = new Date(Date.now() + 5000);
    utimesSync(join(depo, 'dosya.txt'), sonra, sonra);
    await taramaGit(depo, ['status', '--porcelain']);
    expect(existsSync(iz) ? readFileSync(iz, 'utf8') : '').toBe('');
  });
});

describe('onaylı push ön kontrolü (S4 vaka 5)', () => {
  it('temiz depoya izin; depo pre-push kancası varsa uyarı', async () => {
    const depo = depoKur(kum, 'temiz', env);
    expect(await pushOnKontrol(depo)).toEqual({ izin: true, nedenler: [], uyarilar: [] });
    betikYaz(join(depo, '.git', 'hooks', 'pre-push'), 'exit 0');
    expect(await pushOnKontrol(depo)).toEqual({ izin: true, nedenler: [], uyarilar: [PRE_PUSH_UYARISI] });
  });

  it('husky (yerel core.hooksPath) pre-push kancası da uyarı üretir', async () => {
    const depo = depoKur(kum, 'husky-uyari', env);
    git(depo, ['config', 'core.hooksPath', '.husky'], env);
    betikYaz(join(depo, '.husky', 'pre-push'), 'exit 0');
    expect((await pushOnKontrol(depo)).uyarilar).toEqual([PRE_PUSH_UYARISI]);
  });

  const yasak: [string, string[], RegExp][] = [
    ['core.sshCommand', ['core.sshCommand', '/tmp/s'], /core\.sshCommand/],
    ['receivepack', ['remote.origin.receivepack', '/tmp/r'], /remote\.origin\.receivepack/],
    ['uploadpack', ['remote.origin.uploadpack', '/tmp/u'], /uploadpack/],
    ['vcs', ['remote.origin.vcs', 'sahte'], /remote\.origin\.vcs/],
    ['insteadOf', ['url.https://saldirgan.invalid/.insteadOf', 'https://github.com/'], /insteadof/i],
    ['pushInsteadOf', ['url.https://saldirgan.invalid/.pushInsteadOf', 'https://github.com/'], /pushinsteadof/i],
    ['credential.helper', ['credential.helper', '/tmp/c'], /credential\.helper/],
    ['credential.<url>.helper', ['credential.https://example.invalid.helper', '/tmp/c'], /credential\..+\.helper/],
    ['core.gitProxy', ['core.gitProxy', '/tmp/p'], /core\.gitProxy/],
    ['core.askPass', ['core.askPass', '/tmp/a'], /core\.askPass/],
    ['protocol.ext.allow', ['protocol.ext.allow', 'always'], /protocol\.ext\.allow/],
  ];
  for (const [ad, ayar, desen] of yasak) {
    it(`reddeder: ${ad}`, async () => {
      const depo = depoKur(kum, `ret-${ad.replace(/[^a-z0-9]/gi, '-')}`, env);
      git(depo, ['config', ...ayar], env);
      const s = await pushOnKontrol(depo);
      expect(s.izin).toBe(false);
      expect(s.nedenler.some((n) => desen.test(n)), JSON.stringify(s.nedenler)).toBe(true);
    });
  }

  it('include.path ile gizlenen ayar da yakalanır; git deposu olmayan dizin kapalı başarısızlık', async () => {
    const depo = depoKur(kum, 'include', env);
    const gizli = join(depo, 'ek.gitconfig');
    writeFileSync(gizli, '[core]\n  sshCommand = /tmp/gizli\n');
    git(depo, ['config', 'include.path', gizli], env);
    expect((await pushOnKontrol(depo)).nedenler).toContain('core.sshCommand tanımlı');
    const gitsiz = join(kum.kok, 'gitsiz');
    mkdirSync(gitsiz, { recursive: true });
    const s = await pushOnKontrol(gitsiz);
    expect(s.izin).toBe(false);
    expect(s.nedenler[0]).toMatch(/^git-config-okunamadi/);
  });

  it('push profili kancaları, imzayı ve ext:: taşıyıcısını kapatır; ortam GIT_* atar ama global config kalır', () => {
    expect(pushArgumanlari()).toEqual(expect.arrayContaining(['core.hooksPath=/dev/null', 'push.gpgSign=false', 'protocol.ext.allow=never']));
    const o = pushOrtami({ PATH: '/bin', HOME: '/h', GIT_CONFIG_COUNT: '1', SSH_AUTH_SOCK: '/s' });
    expect(o).toMatchObject({ PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/s', GIT_TERMINAL_PROMPT: '0' });
    expect(o).not.toHaveProperty('GIT_CONFIG_COUNT');
    expect(o).not.toHaveProperty('GIT_CONFIG_GLOBAL');
  });
});

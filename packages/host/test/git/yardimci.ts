// Git kapısı testleri için kukla depolar: global config sahte dosyadır (Kullanıcının ~/.gitconfig'i ve
// ~/.git-hooks'u okunmaz/yazılmaz), uzak yalnız yerel bare depo; dış ağ yok.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export interface Kum {
  kok: string;
  /** Sahte global config (`GIT_CONFIG_GLOBAL`). */
  globalConfig: string;
  /** Sahte global kanca dizini (`~/.git-hooks` yerine). */
  globalKancalar: string;
  iz: string;
}

/** Kullanıcının global kancalarının davranış kopyası (S4 gözlemi): claude|anthropic satırını siler, yereli zincirler. */
const ORTAK = `ATIF_DESEN='([Cc]o-[Aa]uthored-[Bb]y:.*([Cc]laude|[Aa]nthropic))|noreply@anthropic\\.com'
yerel_hook() {
  ad="$1"; shift
  ortak=$(git rev-parse --git-common-dir) || return 0
  if [ -x "$ortak/hooks/$ad" ]; then exec "$ortak/hooks/$ad" "$@"; fi
  return 0
}
`;

export function kumKur(onek: string): Kum {
  const kok = mkdtempSync(join(tmpdir(), onek));
  const globalKancalar = join(kok, 'global-kancalar');
  const iz = join(kok, 'iz.txt');
  mkdirSync(globalKancalar, { recursive: true });
  writeFileSync(join(globalKancalar, '_ortak.sh'), ORTAK);
  betikYaz(join(globalKancalar, 'commit-msg'), `. "$(dirname "$0")/_ortak.sh"
echo "global-commit-msg" >> ${JSON.stringify(iz)}
grep -Ev "$ATIF_DESEN" "$1" > "$1.tmp"; mv "$1.tmp" "$1"
yerel_hook commit-msg "$@"`);
  betikYaz(join(globalKancalar, 'pre-push'), `. "$(dirname "$0")/_ortak.sh"
echo "global-pre-push" >> ${JSON.stringify(iz)}
yerel_hook pre-push "$@"`);
  const globalConfig = join(kok, 'global.gitconfig');
  writeFileSync(globalConfig, `[core]\n\thooksPath = ${globalKancalar}\n[init]\n\tdefaultBranch = main\n`);
  return { kok, globalConfig, globalKancalar, iz };
}

export function betikYaz(yol: string, govde: string): void {
  mkdirSync(dirname(yol), { recursive: true });
  writeFileSync(yol, `#!/bin/sh\n${govde}\n`);
  chmodSync(yol, 0o755);
}

/** Temel ortam: `GIT_*` atılır, global config sahte, sistem config kapalı. */
export function temelOrtam(kum: Kum, ek: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const ortam: NodeJS.ProcessEnv = {};
  for (const [ad, deger] of Object.entries(process.env)) if (!/^GIT_/.test(ad) && deger !== undefined) ortam[ad] = deger;
  return { ...ortam, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: kum.globalConfig, ...ek };
}

export function git(depo: string, args: readonly string[], env: NodeJS.ProcessEnv): string {
  return execFileSync('git', ['-C', depo, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function depoKur(kum: Kum, ad: string, env = temelOrtam(kum)): string {
  const depo = join(kum.kok, ad);
  mkdirSync(depo, { recursive: true });
  git(depo, ['init', '-q', '-b', 'main'], env);
  git(depo, ['config', 'user.name', 'Test Kullanici'], env);
  git(depo, ['config', 'user.email', 'test@example.invalid'], env);
  return depo;
}

export function bareKur(kum: Kum, ad: string): string {
  const bare = join(kum.kok, ad);
  git(kum.kok, ['init', '-q', '--bare', bare], temelOrtam(kum));
  return bare;
}

export function commitAt(depo: string, dosya: string, mesaj: string, env: NodeJS.ProcessEnv): string {
  writeFileSync(join(depo, dosya), `${mesaj}\n${Math.random()}\n`);
  git(depo, ['add', dosya], env);
  git(depo, ['commit', '-q', '-m', mesaj], env);
  return git(depo, ['rev-parse', 'HEAD'], env).trim();
}

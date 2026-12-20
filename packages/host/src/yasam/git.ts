import { lstat, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';
import type { Etkinlik } from './kurallar.js';

export type GitGozlemi = Omit<Etkinlik, 'sonGorev'>;

export function projeKoku(yol: string, dosyaYolu: string): string {
  const genis = yol === '~' ? homedir() : yol.startsWith('~/') ? join(homedir(), yol.slice(2)) : yol;
  return isAbsolute(genis) ? genis : resolve(dirname(dosyaYolu), genis);
}

function yokMu(hata: unknown): boolean {
  return typeof hata === 'object' && hata !== null && 'code' in hata && hata.code === 'ENOENT';
}

async function statYoksa(yol: string, oku = stat) {
  try {
    return await oku(yol);
  } catch (hata) {
    if (yokMu(hata)) return null;
    throw hata;
  }
}

/** S4: `for-each-ref` çalışma ağacını işlemez; filtre sürücüleri çağrılmaz. */
export async function gitEtkinligi(yol: string, calistir?: KomutCalistirici): Promise<GitGozlemi | null> {
  try {
    const kok = await realpath(yol);
    const calis = calistir ?? varsayilanCalistirici({
      LC_ALL: 'C', PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_CEILING_DIRECTORIES: dirname(kok),
    }, 5000);
    const sonuc = await calis('/usr/bin/git', [
      '--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'diff.external=',
      '-c', 'core.pager=cat', '-c', 'credential.helper=', '-c', 'core.sshCommand=false',
      '-c', 'protocol.allow=never', '-c', 'core.commitGraph=false',
      'for-each-ref', '--sort=-committerdate', '--count=1', '--format=%(committerdate:unix)', 'refs/heads',
    ], kok);
    if (sonuc.kod === 0) {
      const metin = sonuc.cikti.trim();
      const ms = /^\d+$/.test(metin) ? Number(metin) * 1000 : null;
      return { gitYok: false, sonCommit: Number.isSafeInteger(ms) ? ms : null, degisim: null };
    }
    // Bozuk depo ve okunamayan çalışma ağacı hareketsizlik sayılmaz.
    if (sonuc.kod !== 128 || await statYoksa(join(kok, '.git'), lstat) || await statYoksa(join(kok, 'HEAD'))) return null;
    const [kokStat, srcStat] = await Promise.all([stat(kok), statYoksa(join(kok, 'src'))]);
    if (!kokStat.isDirectory()) return null;
    return { gitYok: true, sonCommit: null, degisim: Math.trunc(Math.max(kokStat.mtimeMs, srcStat?.mtimeMs ?? 0)) };
  } catch {
    return null;
  }
}

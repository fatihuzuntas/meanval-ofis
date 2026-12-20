import { lstat, opendir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { HijyenUyarisi } from '@ofis/contracts';
import { varsayilanCalistirici, type KomutCalistirici } from '../../surec/gozlem.js';
import { ENV_ADI, nesneMi, uyari } from './mcp.js';

const DOKUM = /(?:^|[._-])(?:dump|backup)(?:[._-]|$)|\.(?:sql|dump|dmp|bson|sqlite3?|pgdump)(?:\.(?:gz|zst|zip))?$/i;
const ATLA = new Set(['.git', 'node_modules', '.pnpm-store', '.cache', '.next', 'vendor', 'dist', 'build']);
const MAX_DIZIN = 512;
const MAX_GIRDI = 20_000;

export const gitHijyenCalistirici = (): KomutCalistirici => varsayilanCalistirici({
  LC_ALL: 'C', PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
}, 5000);

function yedekMi(ad: string): boolean {
  return /(?:\.mcp\.json|mcp_config\.json|\.claude\.json|config\.toml|settings\.json).*\.bak(?:\.|$)/i.test(ad);
}

export async function ayarYedekleri(yol: string): Promise<HijyenUyarisi[]> {
  const sonuc: HijyenUyarisi[] = [];
  try {
    for await (const e of await opendir(dirname(yol))) {
      if (e.isFile() && e.name.startsWith(basename(yol)) && yedekMi(e.name)) {
        sonuc.push(uyari('yedek', join(dirname(yol), e.name)));
      }
    }
  } catch {
    // Eksik ayar dizini olağandır.
  }
  return sonuc;
}

async function depoIsareti(kok: string): Promise<boolean | null> {
  try {
    const git = await lstat(join(kok, '.git'));
    return git.isSymbolicLink() ? null : git.isFile() || git.isDirectory();
  } catch (hata) {
    return nesneMi(hata) && hata['code'] === 'ENOENT' ? false : null;
  }
}

async function gitTara(kok: string, projeId: string, calistir: KomutCalistirici): Promise<HijyenUyarisi[]> {
  const say = await calistir('/usr/bin/git', ['--no-pager', '-c', 'core.fsmonitor=false', 'ls-files', '--cached', '-z'], kok);
  if (say.kod !== 0) {
    const depo = await depoIsareti(kok);
    return [uyari(say.kod === 128 && depo === false ? 'git_yok' : 'okunamadi', kok, { projeId })];
  }
  const uyarilar: HijyenUyarisi[] = [];
  for (const yol of new Set(say.cikti.split('\0'))) {
    if (!yol || isAbsolute(yol) || yol.split('/').includes('..')) continue;
    const ad = basename(yol);
    if (ENV_ADI.test(ad)) uyarilar.push(uyari('izlenen_env', join(kok, yol), { projeId }));
    else if (DOKUM.test(ad)) uyarilar.push(uyari('izlenen_dokum', join(kok, yol), { projeId }));
  }
  return uyarilar;
}

async function dizinTara(kok: string, projeId: string): Promise<HijyenUyarisi[]> {
  const sonuc: HijyenUyarisi[] = [];
  const dizinler = [kok];
  let toplamEnv = 0;
  let girdi = 0;
  let eksik = false;
  for (let i = 0; i < dizinler.length && !eksik; i++) {
    const dizin = dizinler[i];
    if (!dizin) continue;
    let envSayisi = 0;
    try {
      for await (const e of await opendir(dizin)) {
        if (++girdi > MAX_GIRDI) { eksik = true; break; }
        const yol = join(dizin, e.name);
        if (e.isDirectory() && !ATLA.has(e.name) && !ENV_ADI.test(e.name) && dizinler.length < MAX_DIZIN) dizinler.push(yol);
        if (!e.isFile()) continue;
        if (ENV_ADI.test(e.name)) envSayisi++;
        else if (yedekMi(e.name)) sonuc.push(uyari('yedek', yol, { projeId }));
      }
    } catch {
      sonuc.push(uyari('okunamadi', dizin, { projeId }));
    }
    toplamEnv += envSayisi;
    if (envSayisi >= 3 && dizin !== kok) sonuc.push(uyari('env_yigini', dizin, { projeId }));
  }
  if (toplamEnv >= 3) sonuc.push(uyari('env_yigini', kok, { projeId }));
  return sonuc;
}

export async function projeHijyeni(kok: string, projeId: string, calistir: KomutCalistirici): Promise<HijyenUyarisi[]> {
  try {
    const gercek = await realpath(resolve(kok));
    if (gercek.split('/').some(ad => ENV_ADI.test(ad))) return [uyari('okunamadi', kok, { projeId })];
    const [git, dizin] = await Promise.all([gitTara(gercek, projeId, calistir), dizinTara(gercek, projeId)]);
    return [...git, ...dizin];
  } catch {
    return [uyari('okunamadi', kok, { projeId })];
  }
}

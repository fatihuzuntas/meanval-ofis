import { lstat, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { redact } from '@ofis/contracts';
import { atifTara, kuralKaynaklari } from './atif.js';
import { gitCalistir, type GitCalistirSecenekleri } from './calistir.js';
import { commitGoruntusuAl, commitGoruntusunuIndeksle } from './commitGoruntusu.js';
import { shTirnak } from './kancaBetikleri.js';
import { depoYapilandirmasiniOku, dinamikSifirlama, pushOrtami, taramaArgumanlari, taramaGit, taramaOrtami } from './profil.js';

export interface TemizDepo {
  head: string;
  dal: string;
}

const ISLEMLER = ['index.lock', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer'];
const HOOKLAR = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-index-change', 'reference-transaction'];
const KIMLIK = {
  GIT_AUTHOR_NAME: 'Meanval Ofis', GIT_AUTHOR_EMAIL: 'ofis@localhost.invalid',
  GIT_COMMITTER_NAME: 'Meanval Ofis', GIT_COMMITTER_EMAIL: 'ofis@localhost.invalid',
};

async function dosya(yol: string) {
  try {
    return await lstat(yol);
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return null;
    throw e;
  }
}

async function konum(depo: string, indeksKilitli = false): Promise<TemizDepo | null> {
  const git = join(depo, '.git');
  if (!(await dosya(git))?.isDirectory()) return null;
  const islemler = indeksKilitli ? ISLEMLER.slice(1) : ISLEMLER;
  if ((await Promise.all(islemler.map(ad => dosya(join(git, ad))))).some(Boolean)) return null;
  const args = [...await taramaArgumanlari(), '-C', depo];
  const env = taramaOrtami();
  const [head, dal] = await Promise.all([
    gitCalistir([...args, 'rev-parse', '--absolute-git-dir', 'HEAD^{commit}'], { env }),
    gitCalistir([...args, 'symbolic-ref', '-q', 'HEAD'], { env }),
  ]);
  const [kok, sha] = head.stdout.trimEnd().split('\n');
  if (head.kod !== 0 || dal.kod !== 0 || kok !== git || !sha || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha)) return null;
  return { head: sha, dal: dal.stdout.trim() };
}

const durum = (depo: string) => taramaGit(depo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);

export async function temizDepoyuSabitle(depo: string): Promise<TemizDepo | null> {
  const nokta = await konum(depo);
  if (nokta === null) return null;
  const s = await durum(depo);
  return s.kod === 0 && s.stdout === '' ? nokta : null;
}

export function yerelCommitMesaji(rapor: string): string {
  const ozet = redact(rapor).split(/\r?\n/).map(s => s.trim())
    .find(s => s.length > 0 && !/^(#|```|\{|\[|[-*]\s*$)/.test(s) && atifTara(s).length === 0);
  const mesaj = ozet?.replace(/^[-*]\s+/, '').slice(0, 100);
  return mesaj && atifTara(mesaj).length === 0 ? mesaj : 'Görev değişikliklerini kaydet';
}

// Depo kancası tanımlıysa commit kullanıcıya kalır. Güvenilen global kancalar kendi sıralarında çalışır.
async function globalKancalar(depo: string, dizin: string, agac: string): Promise<boolean> {
  const yerel = await Promise.all(HOOKLAR.map(ad => dosya(join(depo, '.git', 'hooks', ad))));
  if (yerel.some(s => s && (s.isSymbolicLink() || (s.mode & 0o111) !== 0))) return false;
  const env = pushOrtami();
  const globalAyar = await gitCalistir(['config', '--global', '--path', '--get', 'core.hooksPath'], { env });
  const g = globalAyar.kod === 1 && env['GIT_CONFIG_NOSYSTEM'] !== '1'
    ? await gitCalistir(['config', '--system', '--path', '--get', 'core.hooksPath'], { env }) : globalAyar;
  if (g.kod !== 0 && g.kod !== 1) return false;
  const global = g.stdout.trim();
  if (global && (!isAbsolute(global) || /[\r\n]/.test(global))) return false;
  const denetci = join(dizin, 'mesaj.mjs');
  await writeFile(denetci, `
import { readFileSync } from 'node:fs';
const kurallar = ${JSON.stringify(kuralKaynaklari())}.map(k => new RegExp(k.kaynak, k.bayrak));
const mesaj = readFileSync(process.argv[2], 'utf8');
if (mesaj.split(/\\r?\\n/).some(s => kurallar.some(k => k.test(s)))) process.exitCode = 1;
`, { mode: 0o600 });
  for (const ad of HOOKLAR) {
    const hedef = global ? shTirnak(join(global, ad)) : '';
    const zincir = hedef ? `if [ -x ${hedef} ]; then ${hedef} "$@" || exit $?; fi\n` : '';
    const agacDenetimi = ['pre-commit', 'prepare-commit-msg', 'commit-msg'].includes(ad)
      ? `git diff --cached --quiet --no-ext-diff --no-textconv ${shTirnak(agac)} -- || exit 1\n` : '';
    const denetim = ad === 'commit-msg' ? `exec ${shTirnak(process.execPath)} ${shTirnak(denetci)} "$1"\n` : '';
    if (zincir || agacDenetimi || denetim) await writeFile(join(dizin, ad), '#!/bin/sh\n' + zincir + agacDenetimi + denetim, { mode: 0o700 });
  }
  return true;
}

/** `status --porcelain=v1 -z` yolları (depo köküne göre; yeniden adlandırmada iki yol). */
export function durumYollari(cikti: string): string[] {
  const parcalar = cikti.split('\0');
  const yollar: string[] = [];
  for (let i = 0; i < parcalar.length; i += 1) {
    const kayit = parcalar[i] ?? '';
    if (kayit.length < 4) continue;
    yollar.push(kayit.slice(3));
    if (kayit[0] === 'R' || kayit[0] === 'C') yollar.push(parcalar[++i] ?? '');
  }
  return yollar;
}

/** Sağlayıcının bildirdiği yolu depo köküne göre `/` ayraçlı yola çevirir; depo dışıysa null. */
async function depoGoreli(depo: string, yol: string): Promise<string | null> {
  const disinda = (r: string) => r === '' || r.startsWith('..') || isAbsolute(r);
  const tam = isAbsolute(yol) ? yol : resolve(depo, yol);
  let r = relative(depo, tam);
  if (disinda(r)) {
    const ust = await realpath(dirname(tam)).catch(() => null);
    if (ust === null) return null;
    r = relative(depo, join(ust, basename(tam)));
    if (disinda(r)) return null;
  }
  return r.split(sep).join('/');
}

/**
 * Yalnız başlangıçta temiz, aynı dal ve HEAD'deki değişiklikleri yerel kaydeder. D7 yerelCommit.ts:110:
 * çalışma ağacındaki HER değişiklik sağlayıcının kendi dosya olayında (`kosuYollari`) bildirilmiş
 * olmalıdır; koşu sırasında kullanıcının düzenlediği başka dosya varsa commit hiç atılmaz (kullanıcıya
 * kalır). Yol bildirmeyen taşıyıcıda (`null`) otomatik commit yoktur.
 */
export async function yerelCommit(
  depo: string, once: TemizDepo, rapor: string, izin: () => boolean, kosuYollari: readonly string[] | null,
): Promise<boolean> {
  if (!izin() || kosuYollari === null || kosuYollari.length === 0) return false;
  const an = await konum(depo);
  if (an?.head !== once.head || an.dal !== once.dal) return false;
  const s = await durum(depo);
  if (s.kod !== 0 || s.stdout === '' || /(?:^|[/ ])\.env[^\0/]*(?:\/|\0)/.test(s.stdout)) return false;
  const sahipli = new Set((await Promise.all(kosuYollari.map(y => depoGoreli(depo, y)))).filter((y): y is string => y !== null));
  const yollar = new Set(durumYollari(s.stdout));
  if (yollar.size === 0 || [...yollar].some(y => !sahipli.has(y) || y.includes('\uFFFD'))) return false;
  const goruntu = await commitGoruntusuAl(depo, yollar);
  const ayar = await depoYapilandirmasiniOku(depo);
  if (ayar.some(({ anahtar }) => /^(?:core\.(?:hookspath|worktree)|extensions\.worktreeconfig)$/.test(anahtar))) return false;
  const indeksYolu = join(depo, '.git', 'index');
  const kilitYolu = `${indeksYolu}.lock`;
  const kilit = await open(kilitYolu, 'wx').catch((hata: unknown) => {
    if (hata instanceof Error && 'code' in hata && hata.code === 'EEXIST') return null;
    throw hata;
  });
  if (kilit === null) return false;
  let dizin: string | undefined;
  let indeksYayinlandi = false;
  try {
    const fark = await taramaGit(depo, ['diff', '--cached', '--quiet', once.head, '--']);
    if (fark.kod !== 0) return false;
    dizin = await mkdtemp(join(tmpdir(), 'ofis-commit-'));
    const indeks = join(dizin, 'index');
    const args = [...await taramaArgumanlari(), ...dinamikSifirlama(ayar), '--literal-pathspecs',
      '-c', `core.hooksPath=${dizin}`, '-c', 'commit.gpgSign=false', '-c', 'gc.auto=0', '-C', depo];
    const env = { ...taramaOrtami(), ...KIMLIK, GIT_INDEX_FILE: indeks };
    const calistir = (gitArgs: readonly string[], girdi?: GitCalistirSecenekleri['girdi']) =>
      gitCalistir([...args, ...gitArgs], girdi === undefined ? { env } : { env, girdi });
    if ((await calistir(['read-tree', once.head])).kod !== 0) return false;
    if (!await commitGoruntusunuIndeksle(calistir, depo, goruntu, once.head.length) || !izin()) return false;
    const hazir = await calistir(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', once.head]);
    // İndeksteki farkların tamamı koşunun doğrulanan yollarında kalmalı.
    if (hazir.kod !== 0 || hazir.stdout === '' || hazir.stdout.slice(0, -1).split('\0').some(y => !yollar.has(y))) return false;
    const agac = await calistir(['write-tree']);
    if (agac.kod !== 0 || !await globalKancalar(depo, dizin, agac.stdout.trim())) return false;
    const guncel = await konum(depo, true);
    if (guncel?.head !== once.head || guncel.dal !== once.dal || !izin()) return false;
    await kilit.writeFile(await readFile(indeks));
    await kilit.sync();
    if ((await calistir(['commit', '-m', yerelCommitMesaji(rapor)])).kod !== 0) return false;
    await rename(kilitYolu, indeksYolu);
    indeksYayinlandi = true;
    return true;
  } finally {
    await kilit.close();
    if (!indeksYayinlandi) await rm(kilitYolu, { force: true });
    if (dizin !== undefined) await rm(dizin, { recursive: true, force: true });
  }
}

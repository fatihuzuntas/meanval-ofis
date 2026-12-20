import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, readlink, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import type { GitCiktisi } from './calistir.js';

type Git = (args: readonly string[], girdi?: string | Buffer | Readable) => Promise<GitCiktisi>;
export type DosyaGoruntuleri = ReadonlyMap<string, BigIntStats | null>;

async function durum(tam: string): Promise<BigIntStats | null> {
  try {
    return await lstat(tam, { bigint: true });
  } catch (e) {
    if (e instanceof Error && 'code' in e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    throw e;
  }
}

export async function commitGoruntusuAl(depo: string, yollar: ReadonlySet<string>): Promise<DosyaGoruntuleri> {
  const goruntuler = new Map<string, BigIntStats | null>();
  for (const yol of yollar) goruntuler.set(yol, await durum(join(depo, yol)));
  return goruntuler;
}

function ayniDosya(once: BigIntStats, sonra: BigIntStats | null): boolean {
  return sonra !== null && once.dev === sonra.dev && once.ino === sonra.ino && once.mode === sonra.mode &&
    once.size === sonra.size && once.mtimeNs === sonra.mtimeNs && once.ctimeNs === sonra.ctimeNs;
}

async function blobYaz(git: Git, depo: string, yol: string, once: BigIntStats, mod: string): Promise<string | null> {
  const tam = join(depo, yol);
  const ust = dirname(tam);
  const args = ['hash-object', '-w', '--stdin', mod === '120000' ? '--no-filters' : `--path=${yol}`];
  try {
    if (await realpath(ust) !== ust) return null;
    if (once.isSymbolicLink()) {
      const veri = await readlink(tam, { encoding: 'buffer' });
      if (!ayniDosya(once, await durum(tam)) || await realpath(ust) !== ust) return null;
      const blob = await git(args, veri);
      return blob.kod === 0 ? blob.stdout.trim() : null;
    }
    const dosya = await open(tam, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!ayniDosya(once, await dosya.stat({ bigint: true })) || await realpath(ust) !== ust) return null;
      const blob = await git(args, dosya.createReadStream({ autoClose: false }));
      return blob.kod === 0 && ayniDosya(once, await dosya.stat({ bigint: true })) ? blob.stdout.trim() : null;
    } finally {
      await dosya.close();
    }
  } catch (e) {
    if (e instanceof Error && 'code' in e && ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(String(e.code))) return null;
    throw e;
  }
}

/** Geçici indeksi doğrulanmış blob kimliklerinden kurar. */
export async function commitGoruntusunuIndeksle(
  git: Git, depo: string, dosyalar: DosyaGoruntuleri, hashUzunlugu: number,
): Promise<boolean> {
  const [indeks, dosyaModu, simgeselBag] = await Promise.all([
    git(['ls-files', '--stage', '-z']),
    git(['config', '--bool', '--get', 'core.filemode']),
    git(['config', '--bool', '--get', 'core.symlinks']),
  ]);
  if (indeks.kod !== 0 || dosyaModu.kod > 1 || simgeselBag.kod > 1) return false;
  const mevcutModlar = new Map<string, string>();
  for (const satir of indeks.stdout.split('\0')) {
    const yol = satir.slice(satir.indexOf('\t') + 1);
    if (dosyalar.has(yol)) mevcutModlar.set(yol, satir.slice(0, 6));
  }
  const sifir = '0'.repeat(hashUzunlugu);
  const silinenler: string[] = [];
  const kayitlar: string[] = [];
  const kipGuvenilir = dosyaModu.stdout.trim() !== 'false';
  const bagDestegi = simgeselBag.stdout.trim() !== 'false';
  for (const [yol, once] of dosyalar) {
    const mevcut = mevcutModlar.get(yol);
    if (mevcut === '160000') return false; // Alt depo için dosya blob'u yok.
    if (once === null || once.isDirectory()) {
      if (mevcut === undefined) return false;
      const guncel = await durum(join(depo, yol));
      if (once === null ? guncel !== null : !ayniDosya(once, guncel)) return false;
      silinenler.push(`0 ${sifir}\t${yol}\0`);
      continue;
    }
    if (!once.isFile() && !once.isSymbolicLink()) return false;
    const bag = once.isSymbolicLink() || (mevcut === '120000' && !bagDestegi);
    const calistirilabilir = kipGuvenilir ? (once.mode & 0o100n) !== 0n : mevcut === '100755';
    const mod = bag ? '120000' : calistirilabilir ? '100755' : '100644';
    const blob = await blobYaz(git, depo, yol, once, mod);
    if (blob === null || blob.length !== hashUzunlugu || !/^[0-9a-f]+$/.test(blob)) return false;
    kayitlar.push(`${mod} ${blob}\t${yol}\0`);
  }
  // Bir dosya dizine dönüşebileceği için eski yollar önce silinir.
  return (await git(['update-index', '-z', '--index-info'], silinenler.join('') + kayitlar.join(''))).kod === 0;
}

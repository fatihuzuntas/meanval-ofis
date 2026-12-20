import { constants, closeSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';

export function kasaDosyasiVarMi(yol: string): boolean {
  const bilgi = lstatSync(yol, { throwIfNoEntry: false });
  if (bilgi === undefined) return false;
  if (!bilgi.isFile()) throw new Error('Kişisel kasa yolu normal bir dosya olmalı');
  return true;
}

export function ozelDizinHazirlaSync(yol: string): void {
  mkdirSync(yol, { recursive: true, mode: 0o700 });
  const once = lstatSync(yol);
  if (!once.isDirectory() || once.isSymbolicLink() || (process.getuid && once.uid !== process.getuid())) {
    throw new Error('Kasa dizini güvenli değil');
  }
  const dosya = openSync(yol, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const sonra = fstatSync(dosya);
    if (once.dev !== sonra.dev || once.ino !== sonra.ino) throw new Error('Kasa dizini değişti');
    if ((sonra.mode & 0o777) !== 0o700) fchmodSync(dosya, 0o700);
  } finally {
    closeSync(dosya);
  }
}

import { isAbsolute } from 'node:path';
import { statSync } from 'node:fs';
import type { KosuTanimi } from '@ofis/contracts';

const DIZINLER = new WeakMap<KosuTanimi, string | null>();

export function hesapDizininiSabitle(t: KosuTanimi, dizin: string | null | undefined): void {
  if (dizin !== undefined) DIZINLER.set(t, dizin);
}

export function sabitHesapDizini(t: KosuTanimi, oku: () => string | undefined): string | undefined {
  const dizin = DIZINLER.get(t);
  if (dizin === undefined) return oku();
  if (dizin === null) return undefined;
  if (!isAbsolute(dizin) || statSync(dizin, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error('Sabit hesap dizini kullanılamıyor');
  }
  return dizin;
}

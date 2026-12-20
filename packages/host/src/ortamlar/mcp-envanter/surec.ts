// Süreç grubu denetimi: `ps` okuma, grup öldürme, artık süreç sayımı (S9 §5).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename } from 'node:path';
import type { PsSatiri } from './tipler.js';

const calistir = promisify(execFile);

export async function varsayilanPsOku(): Promise<PsSatiri[]> {
  const { stdout } = await calistir('ps', ['-axo', 'pid=,pgid=,comm='], { encoding: 'utf8' });
  const sonuc: PsSatiri[] = [];
  for (const satir of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(satir);
    if (m) sonuc.push({ pid: Number(m[1]), pgid: Number(m[2]), comm: basename((m[3] ?? '').split(' ')[0] ?? '') });
  }
  return sonuc;
}

const canliGruplar = new Set<number>();
let cikisKancasi = false;

/** Host çıkışında bekleyen süreç gruplarını öldürür. */
export function bekleyenGruplariOldur(): void {
  for (const pgid of canliGruplar) grubuOldur(pgid);
  canliGruplar.clear();
}

export function grubuIzle(pgid: number): void {
  canliGruplar.add(pgid);
  if (!cikisKancasi) {
    cikisKancasi = true;
    process.once('exit', bekleyenGruplariOldur);
  }
}

export function grubuBirak(pgid: number): void {
  canliGruplar.delete(pgid);
}

export function grubuOldur(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL');
  } catch {
    // grup zaten yok
  }
}

export async function grupUyeSayisi(psOku: () => Promise<PsSatiri[]>, pgid: number): Promise<number> {
  try {
    return (await psOku()).filter((p) => p.pgid === pgid).length;
  } catch {
    return 0;
  }
}

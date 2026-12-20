// Artefakt adayları sağlayıcının bildirdiği yollardan ve koşunun çıktı dizininden gelir.
import { lstat, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, isAbsolute, join, resolve } from 'node:path';
import type { KosuTanimi } from '@ofis/contracts';
import { sabitHesapDizini } from '../adapters/ortak/hesapDizini.js';
import type { KosuSonrasiBilgi } from '../orkestrasyon/kosu.js';

/** Hiç gezilmeyen dizinler: VCS, bağımlılık, derleme/önbellek çıktıları. */
export const ATLANAN_DIZINLER: ReadonlySet<string> = new Set([
  '.git', 'node_modules', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vite', '.cache', '.parcel-cache',
  'dist', 'build', 'out', 'coverage', 'target', '.venv', 'venv', '__pycache__', '.gradle', 'Pods', 'DerivedData',
]);

/** Toplayıcının tanıdığı çıktı türleri (artifacts/mime.ts). */
const CIKTI_UZANTILARI: ReadonlySet<string> = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf', '.mp4', '.mp3', '.wav', '.zip',
]);

export const ADAY_DERINLIGI = 6;
export const ADAY_SINIRI = 200;
/** Gezilecek en çok girdi (büyük depoda süre sınırı). */
export const GEZINTI_SINIRI = 20_000;

export async function artefaktAdaylari(
  kok: string, pencere: { baslangicMs: number; bitisMs: number },
): Promise<string[]> {
  const adaylar: string[] = [];
  let gezilen = 0;
  const yurut = async (dizin: string, derinlik: number): Promise<void> => {
    if (derinlik > ADAY_DERINLIGI || adaylar.length >= ADAY_SINIRI || gezilen >= GEZINTI_SINIRI) return;
    let girdiler;
    try {
      girdiler = await readdir(dizin, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of girdiler) {
      if (adaylar.length >= ADAY_SINIRI || ++gezilen >= GEZINTI_SINIRI) return;
      if (e.isSymbolicLink()) continue;
      const tam = join(dizin, e.name);
      if (e.isDirectory()) {
        if (!ATLANAN_DIZINLER.has(e.name)) await yurut(tam, derinlik + 1);
      } else if (e.isFile() && CIKTI_UZANTILARI.has(extname(e.name).toLowerCase())) {
        const st = await lstat(tam).catch(() => null);
        if (st !== null && st.mtimeMs >= pencere.baslangicMs && st.mtimeMs <= pencere.bitisMs) adaylar.push(tam);
      }
    }
  };
  await yurut(kok, 0);
  return adaylar;
}

const OTURUM_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Sağlayıcının yalnız bu koşunun oturumuna ayrılmış çıktı dizini (plan §23.4); yoksa null. */
export function saglayiciCiktiDizini(saglayici: string, t: KosuTanimi, oturumId: string | null | undefined, ev = homedir()): string | null {
  if (oturumId === null || oturumId === undefined || !OTURUM_DESENI.test(oturumId)) return null;
  if (saglayici === 'agy') return join(ev, '.gemini', 'antigravity-cli', 'brain', oturumId);
  if (saglayici !== 'codex') return null;
  let home: string | undefined;
  try {
    home = sabitHesapDizini(t, () => undefined);
  } catch {
    return null;
  }
  return join(home ?? join(ev, '.codex'), 'generated_images', oturumId);
}

/** Projede yalnız bildirilen dosyalar, sağlayıcı alanında yalnız bu oturumun dizini incelenir. */
export async function kosuArtefaktAdaylari(
  saglayici: string, t: KosuTanimi, pencere: { baslangicMs: number; bitisMs: number }, ek: KosuSonrasiBilgi = {}, ev?: string,
): Promise<{ adaylar: string[]; kokler: string[] }> {
  const adaylar: string[] = [];
  for (const yol of ek.degisenYollar?.slice(0, ADAY_SINIRI) ?? []) {
    const tam = isAbsolute(yol) ? yol : resolve(t.cwd, yol);
    if (!CIKTI_UZANTILARI.has(extname(tam).toLowerCase())) continue;
    const st = await lstat(tam).catch(() => null);
    if (st?.isFile() === true && st.mtimeMs >= pencere.baslangicMs && st.mtimeMs <= pencere.bitisMs) adaylar.push(tam);
  }
  const kokler = [t.cwd];
  const dizin = saglayiciCiktiDizini(saglayici, t, ek.oturumId, ev);
  if (dizin !== null && (await lstat(dizin).catch(() => null))?.isDirectory() === true) {
    kokler.push(dizin);
    adaylar.push(...await artefaktAdaylari(dizin, pencere));
  }
  return { adaylar, kokler };
}

// Uygulama logları (plan §5.3): stdout/stderr doğrudan dosyaya bağlanır (host ölse de yazım sürer).
// Dosya 10 MB'ı geçince kopyala-kes ile döner; profil başına son 5 dosya tutulur.
import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { copyFile, mkdir, open, readdir, rm, stat, truncate } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { redact } from '@ofis/contracts';

export const LOG_DONME_BAYT = 10 * 1024 * 1024;
export const LOG_TUTULAN = 5;
const KUYRUK_PENCERESI = 256 * 1024;
const GUVENLI = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** `<veri>/calistir/<proje>/<profil>/` — kimlikler yol ayırıcı taşıyamaz. */
export function logDizini(veriDizini: string, projeId: string, profilId: string): string {
  if (!GUVENLI.test(projeId) || !GUVENLI.test(profilId)) throw new Error('Geçersiz proje/profil kimliği');
  return join(veriDizini, 'calistir', projeId, profilId);
}

function zamanAdi(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, '-');
}

/** Yeni log dosyası oluşturur ve O_APPEND tanımlayıcısını döndürür (çağıran spawn sonrası kapatır). */
export async function logAc(veriDizini: string, projeId: string, profilId: string, simdi: number): Promise<{ yol: string; fd: number }> {
  const dizin = logDizini(veriDizini, projeId, profilId);
  await mkdir(dizin, { recursive: true, mode: 0o700 });
  let yol = join(dizin, `${zamanAdi(simdi)}.log`);
  for (let i = 1; i < 100; i++) {
    try {
      const fd = openSync(yol, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      if (!fstatSync(fd).isFile()) {
        closeSync(fd);
        throw new Error('Log yolu düz dosya değil');
      }
      return { yol, fd };
    } catch (hata) {
      if ((hata as NodeJS.ErrnoException).code !== 'EEXIST') throw hata;
      yol = join(dizin, `${zamanAdi(simdi)}-${i}.log`);
    }
  }
  throw new Error('Log dosyası oluşturulamadı');
}

/** Profil dizininde en yeni `tut` log dosyası dışındakileri siler (etkin dosya korunur). */
export async function eskiLoglariBuda(dizin: string, etkin: readonly string[] = [], tut = LOG_TUTULAN): Promise<void> {
  let girdiler: string[];
  try {
    girdiler = (await readdir(dizin)).filter(a => a.endsWith('.log'));
  } catch {
    return;
  }
  const zamanli = await Promise.all(girdiler.map(async (ad) => {
    try {
      return { ad, ms: (await stat(join(dizin, ad))).mtimeMs };
    } catch {
      return { ad, ms: 0 };
    }
  }));
  zamanli.sort((a, b) => b.ms - a.ms);
  const korunan = new Set(etkin.map(e => basename(e)));
  let kalan = tut - korunan.size;
  for (const g of zamanli) {
    if (korunan.has(g.ad)) continue;
    if (kalan > 0) { kalan--; continue; }
    await rm(join(dizin, g.ad), { force: true });
  }
}

/**
 * Etkin dosya sınırı aştıysa kopyala-kes: içerik `<ad>.<zaman>.log`'a kopyalanır, asıl dosya
 * kesilir. Çocuk O_APPEND ile yazdığından yazım yeni sona devam eder (kopya ile kesme arasındaki
 * çok kısa pencerede satır kaybı olabilir). Döndüyse true.
 */
export async function logDondur(yol: string, simdi: number, sinir = LOG_DONME_BAYT): Promise<boolean> {
  let boyut: number;
  try {
    boyut = (await stat(yol)).size;
  } catch {
    return false;
  }
  if (boyut <= sinir) return false;
  const parca = join(dirname(yol), `${basename(yol, '.log')}.${zamanAdi(simdi)}.log`);
  await copyFile(yol, parca, constants.COPYFILE_EXCL);
  await truncate(yol, 0);
  await eskiLoglariBuda(dirname(yol), [yol]);
  return true;
}

/** Son `n` satır (en çok 256 KB pencere), her satır `redact()`'tan geçer. */
export async function sonSatirlar(yol: string, n: number, ekSirlar?: Iterable<string>): Promise<{ satirlar: string[]; kesik: boolean }> {
  let el;
  try {
    el = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return { satirlar: [], kesik: false };
  }
  try {
    const { size } = await el.stat();
    const bas = Math.max(0, size - KUYRUK_PENCERESI);
    const tampon = Buffer.alloc(size - bas);
    if (tampon.length > 0) await el.read(tampon, 0, tampon.length, bas);
    let satirlar = tampon.toString('utf8').split(/\r?\n/);
    if (bas > 0) satirlar = satirlar.slice(1); // yarım ilk satır
    if (satirlar.at(-1) === '') satirlar.pop();
    const kesik = bas > 0 || satirlar.length > n;
    const secenek = ekSirlar ? { kayitliSirlar: ekSirlar } : undefined;
    // eslint-disable-next-line no-control-regex
    const temiz = satirlar.slice(-n).map(s => redact(s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').slice(0, 4000), secenek));
    return { satirlar: temiz, kesik };
  } finally {
    await el.close();
  }
}

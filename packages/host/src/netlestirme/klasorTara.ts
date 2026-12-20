// Yerel klasör taraması (kabuk yok): proje kökünün birinci düzeyi, yalnız `.git/config`
// (ve worktree için `.git` dosyası → `commondir`) okunur, en çok 300 dizin.
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { bagDegeriNormalize, repoNormalize } from '../musteri/bagDegeri.js';

export const KLASOR_TARA_AZAMI = 300;
const CONFIG_BAYT_AZAMI = 64 * 1024;

export interface YerelKlasorKaydi {
  /** Normalize mutlak yol. */
  yol: string;
  /** Klasör adı. */
  ad: string;
  /** `.git/config` `[remote "origin"]` GitHub `sahip/ad` (küçük harf); yoksa null. */
  originRepo: string | null;
  /** `.git` dosya (worktree / kopya) mı. */
  worktreeMi: boolean;
  /** Worktree ise ana çalışma klasörünün normalize mutlak yolu; bulunamazsa null. */
  anaKlasorYolu: string | null;
}

/** `.git/config` metninden `[remote "origin"]` altındaki ilk `url = ...` değerini çıkarır. */
export function gitConfigOriginOku(icerik: string): string | null {
  let originIcinde = false;
  for (const hamSatir of icerik.split(/\r?\n/)) {
    const satir = hamSatir.trim();
    if (satir === '' || satir.startsWith('#') || satir.startsWith(';')) continue;
    if (satir.startsWith('[')) {
      originIcinde = /^\[remote\s+"origin"\]$/i.test(satir);
      continue;
    }
    if (!originIcinde) continue;
    const m = /^url\s*=\s*(.+)$/i.exec(satir);
    if (m?.[1] !== undefined) return repoNormalize(m[1].trim());
  }
  return null;
}

function guvenliOku(dosyaYolu: string): string | null {
  try {
    const st = statSync(dosyaYolu);
    if (!st.isFile() || st.size > CONFIG_BAYT_AZAMI) return null;
    return readFileSync(dosyaYolu, 'utf8');
  } catch {
    return null;
  }
}

/** `.git` dosyası (worktree) için ortak git dizinini (`<ana>/.git`) ve ana çalışma klasörünü çözer. */
function worktreeCoz(klasorYolu: string, gitDosyaIcerigi: string): { commonGitDir: string | null; anaKlasorYolu: string | null } {
  const m = /^gitdir:\s*(.+)$/m.exec(gitDosyaIcerigi);
  if (m?.[1] === undefined) return { commonGitDir: null, anaKlasorYolu: null };
  const ham = m[1].trim();
  const gitDir = isAbsolute(ham) ? ham : resolve(klasorYolu, ham);
  const commondirHam = guvenliOku(join(gitDir, 'commondir'))?.trim();
  const commonGitDir = commondirHam ? (isAbsolute(commondirHam) ? commondirHam : resolve(gitDir, commondirHam)) : gitDir;
  const anaAday = bagDegeriNormalize('klasor', dirname(commonGitDir));
  // Ana klasör kendisiyle aynıysa (worktree değilse) null.
  const anaKlasorYolu = anaAday !== null && anaAday !== klasorYolu ? anaAday : null;
  return { commonGitDir, anaKlasorYolu };
}

function klasorIncele(kok: string, ad: string): YerelKlasorKaydi | null {
  const yol = bagDegeriNormalize('klasor', join(kok, ad));
  if (yol === null) return null;
  const gitYolu = join(yol, '.git');
  let originRepo: string | null = null;
  let worktreeMi = false;
  let anaKlasorYolu: string | null = null;
  try {
    const st = lstatSync(gitYolu);
    if (st.isDirectory()) {
      const cfg = guvenliOku(join(gitYolu, 'config'));
      if (cfg !== null) originRepo = gitConfigOriginOku(cfg);
    } else if (st.isFile()) {
      worktreeMi = true;
      const icerik = guvenliOku(gitYolu);
      if (icerik !== null) {
        const coz = worktreeCoz(yol, icerik);
        anaKlasorYolu = coz.anaKlasorYolu;
        const cfg = coz.commonGitDir === null ? null : guvenliOku(join(coz.commonGitDir, 'config'));
        if (cfg !== null) originRepo = gitConfigOriginOku(cfg);
      }
    }
  } catch {
    // `.git` yoksa ya da okunamıyorsa salt klasör adayı olarak kalır.
  }
  return { yol, ad, originRepo, worktreeMi, anaKlasorYolu };
}

/** Proje kökünün birinci düzey klasörlerini tarar (gizli dizinler ve sembolik bağlar atlanır). */
export function klasorleriTara(kokYolu: string, azami = KLASOR_TARA_AZAMI): YerelKlasorKaydi[] {
  let girdiler: { name: string; isDirectory(): boolean }[];
  try {
    girdiler = readdirSync(kokYolu, { withFileTypes: true });
  } catch {
    return [];
  }
  const adlar = girdiler
    .filter((g) => g.isDirectory() && !g.name.startsWith('.'))
    .map((g) => g.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, azami);
  const sonuc: YerelKlasorKaydi[] = [];
  for (const ad of adlar) {
    const kayit = klasorIncele(kokYolu, ad);
    if (kayit !== null) sonuc.push(kayit);
  }
  return sonuc;
}

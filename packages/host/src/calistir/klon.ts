// Klonla (plan §22.4, M2 kabul 5): geçici kardeş dizine `gh repo clone`, başarıda atomik yeniden
// adlandırma. Yarıda kalan klon güvenle yeniden denenir; mevcut klasör ve kimliği uyuşmayan ya da
// git'siz klasör asla ezilmez; aynı repo zaten klonluysa yeniden kullanılır (çift klon yok).
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { redact } from '@ofis/contracts';
import { canonicalGithubRemote, dogrulanmisGithubRemote, sshTakmaAdCozucu } from '../github/eslestir.js';
import type { KomutCalistirici } from '../surec/gozlem.js';

export type KlonSonucu =
  | { durum: 'hazir'; yol: string; yeniKlon: boolean }
  | { durum: 'cakisma'; yol: string; oneriAd: string; neden: 'baska_repo' | 'gitsiz' | 'dosya' | 'takma_ad_dogrulanamadi' }
  | { durum: 'klon_hatasi'; yol: string; hata: string };

export interface KlonGirdisi {
  repo: string;
  hedefAd?: string;
  klonKoku: string;
  /** Login kabuğu ortamlı çalıştırıcı (gh/git PATH'i için). */
  calistir: KomutCalistirici;
}

const GECICI_ON = '.klonlaniyor-';

/**
 * Uzak URL'den `owner/ad` (küçük harf), yalnız ayrıştırma; çözülemezse null. Kimlik kararı
 * `uzakKimlik`'te envanterle aynı doğrulanmış eşlemeyle (SSH takma adı `ssh -G`) verilir.
 */
export function repoKimligiCoz(url: string): string | null {
  return canonicalGithubRemote(url);
}

async function var_(yol: string): Promise<'yok' | 'dizin' | 'diger'> {
  try {
    const b = await lstat(yol);
    return b.isDirectory() && !b.isSymbolicLink() ? 'dizin' : 'diger';
  } catch {
    return 'yok';
  }
}

/** Dizinin origin uzak kimliği: ham ayrıştırma ve doğrulanmış kimlik (git/ssh -G salt okur, bağlanmaz). */
async function uzakKimlik(dizin: string, calistir: KomutCalistirici): Promise<{ ham: string | null; dogrulanmis: string | null }> {
  const { kod, cikti } = await calistir('/usr/bin/git', ['-C', dizin, 'remote', 'get-url', 'origin']);
  if (kod !== 0) return { ham: null, dogrulanmis: null };
  return { ham: repoKimligiCoz(cikti), dogrulanmis: await dogrulanmisGithubRemote(cikti, sshTakmaAdCozucu(calistir)) };
}

async function oneriAdBul(kok: string, ad: string): Promise<string> {
  for (let i = 2; i < 100; i++) {
    const aday = `${ad}-${i}`;
    if (await var_(join(kok, aday)) === 'yok') return aday;
  }
  return `${ad}-${randomBytes(3).toString('hex')}`;
}

/** Önceki çökmüş denemelerin geçici dizinleri (yalnız bizim önekimizle) temizlenir. */
async function bayatGecicileriSil(kok: string, ad: string): Promise<void> {
  let girdiler: string[];
  try {
    girdiler = await readdir(kok);
  } catch {
    return;
  }
  const on = `.${ad}${GECICI_ON}`;
  for (const g of girdiler) {
    if (g.startsWith(on) && /^[0-9a-f]{12}$/.test(g.slice(on.length))) await rm(join(kok, g), { recursive: true, force: true });
  }
}

export async function klonla(g: KlonGirdisi): Promise<KlonSonucu> {
  const ad = g.hedefAd ?? g.repo.split('/')[1] ?? '';
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(ad) || ad === '.' || ad === '..') {
    return { durum: 'klon_hatasi', yol: g.klonKoku, hata: 'Geçersiz klasör adı' };
  }
  const hedef = join(g.klonKoku, ad);
  const beklenen = g.repo.toLowerCase();
  await mkdir(g.klonKoku, { recursive: true });
  await bayatGecicileriSil(g.klonKoku, ad);

  const mevcut = await var_(hedef);
  if (mevcut !== 'yok') return mevcutDenetle(g, hedef, ad, mevcut, beklenen);

  const gecici = join(g.klonKoku, `.${ad}${GECICI_ON}${randomBytes(6).toString('hex')}`);
  const { kod, cikti } = await g.calistir('/bin/zsh', ['-lc', 'gh repo clone "$1" "$2" -- --quiet', 'zsh', g.repo, gecici]);
  if (kod !== 0) {
    await rm(gecici, { recursive: true, force: true });
    return { durum: 'klon_hatasi', yol: hedef, hata: redact(cikti.trim().slice(-400)) || 'gh repo clone başarısız' };
  }
  if ((await uzakKimlik(gecici, g.calistir)).dogrulanmis !== beklenen) {
    await rm(gecici, { recursive: true, force: true });
    return { durum: 'klon_hatasi', yol: hedef, hata: 'Klonun uzak kimliği beklenen repo ile uyuşmuyor' };
  }
  // Arada aynı adla klasör oluştuysa ezme.
  const arada = await var_(hedef);
  if (arada !== 'yok') {
    await rm(gecici, { recursive: true, force: true });
    return mevcutDenetle(g, hedef, ad, arada, beklenen);
  }
  await rename(gecici, hedef);
  return { durum: 'hazir', yol: hedef, yeniKlon: true };
}

async function mevcutDenetle(
  g: KlonGirdisi, hedef: string, ad: string, tur: 'dizin' | 'diger', beklenen: string,
): Promise<KlonSonucu> {
  const oneriAd = await oneriAdBul(g.klonKoku, ad);
  if (tur !== 'dizin') return { durum: 'cakisma', yol: hedef, oneriAd, neden: 'dosya' };
  if (await var_(join(hedef, '.git')) === 'yok') return { durum: 'cakisma', yol: hedef, oneriAd, neden: 'gitsiz' };
  const kimlik = await uzakKimlik(hedef, g.calistir);
  if (kimlik.dogrulanmis === beklenen) return { durum: 'hazir', yol: hedef, yeniKlon: false };
  // Aynı owner/repo ama takma adın GitHub'a gittiği kanıtlanamadı: mevcut kod istenen repo sayılmaz.
  const neden = kimlik.ham === beklenen ? 'takma_ad_dogrulanamadi' : 'baska_repo';
  return { durum: 'cakisma', yol: hedef, oneriAd, neden };
}

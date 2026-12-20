// Ek hesap dizinleri (plan §9.1, Ek B #13-14). Dizin: <veri>/hesaplar/<saglayici>/<id> (0700).
// Claude: paylaşılan kurulum ~/.claude/* → symlink; `.claude.json` ve kimlik dosyaları ASLA.
// Codex: yalnız küçük config.toml. ~/.claude ve ~/.codex içine hiçbir şey yazılmaz.
import { constants } from 'node:fs';
import { lstat, mkdir, open, rm, symlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { EkHesapSaglayicisi } from '@ofis/contracts';
import { ozelDizinHazirla } from '../yollar.js';

/** Plan §9.1: Kullanıcının kurulumu her ek Claude hesabında aynıdır. */
export const CLAUDE_SYMLINK_LISTESI = ['settings.json', 'CLAUDE.md', 'agents', 'skills', 'commands', 'hooks', 'plugins'] as const;
/** Hiçbir koşulda bağlanmaz/kopyalanmaz (hesaba özel kimlik ve kullanıcı kapsamlı MCP). */
export const ASLA_BAGLANMAZ: readonly string[] = ['.claude.json', '.credentials.json', 'auth.json'];
export const CODEX_CONFIG = 'cli_auth_credentials_store = "file"\n';
export const HESAP_KIMLIGI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function hesaplarKoku(veri: string): string {
  return join(veri, 'hesaplar');
}

export function hesapDizini(veri: string, saglayici: EkHesapSaglayicisi, id: string): string {
  if (!HESAP_KIMLIGI.test(id) || id.includes('..')) throw new Error('Geçersiz hesap kimliği');
  return join(hesaplarKoku(veri), saglayici, id);
}

/**
 * Kimlik kaydı (D7 servis.ts:59): ayrılan ek hesap kimliği ve dizini bir daha verilmez. Kuyruktaki
 * koşunun sabitlenmiş dizini böylece silinmiş hesabın yerine kurulan yeni hesaba çözülemez.
 */
export function kimlikKaydiYolu(veri: string, saglayici: EkHesapSaglayicisi, id: string): string {
  if (!HESAP_KIMLIGI.test(id) || id.includes('..')) throw new Error('Geçersiz hesap kimliği');
  return join(hesaplarKoku(veri), '.ayrilan', `${saglayici}-${id}`);
}

/** Kimliği kalıcı olarak ayırır; zaten ayrılmışsa false (yarışta ikinci ayırma düşer). */
export async function kimlikAyir(veri: string, saglayici: EkHesapSaglayicisi, id: string): Promise<boolean> {
  const yol = kimlikKaydiYolu(veri, saglayici, id);
  await ozelDizinHazirla(hesaplarKoku(veri));
  await ozelDizinHazirla(join(hesaplarKoku(veri), '.ayrilan'));
  try {
    const f = await open(yol, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    await f.close();
    return true;
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'EEXIST') {
      const kayit = await lstat(yol);
      if (kayit.isFile() && (process.getuid === undefined || kayit.uid === process.getuid())) return false;
    }
    throw e;
  }
}

export function komutDosyaYolu(veri: string, saglayici: EkHesapSaglayicisi, id: string): string {
  if (!HESAP_KIMLIGI.test(id) || id.includes('..')) throw new Error('Geçersiz hesap kimliği');
  return join(hesaplarKoku(veri), 'komutlar', `giris-${saglayici}-${id}.command`);
}

/** `yol`, `kok` altında (kendisi hariç) mı; sözdizimsel denetim. */
export function altindaMi(kok: string, yol: string): boolean {
  const k = resolve(kok);
  const y = resolve(yol);
  return y !== k && y.startsWith(k + sep);
}

export interface DizinSecenekleri {
  veri: string;
  /** Kullanıcının ev dizini; paylaşılan kurulumun kaynağı `<ev>/.claude`. */
  ev: string;
  saglayici: EkHesapSaglayicisi;
  id: string;
}

export interface DizinSonucu {
  dizin: string;
  /** Oluşturulan symlink adları (kaynak yoksa atlanır). */
  baglananlar: string[];
}

async function varMi(yol: string): Promise<boolean> {
  try {
    await lstat(yol);
    return true;
  } catch {
    return false;
  }
}

/** Dizini kurar. Mevcut bir hesap dizinini ezmez: aynı kimlik varsa symlink'ler tamamlanır. */
export async function hesapDiziniKur(s: DizinSecenekleri): Promise<DizinSonucu> {
  const dizin = hesapDizini(s.veri, s.saglayici, s.id);
  await mkdir(hesaplarKoku(s.veri), { recursive: true, mode: 0o700 });
  await ozelDizinHazirla(hesaplarKoku(s.veri));
  await mkdir(join(hesaplarKoku(s.veri), s.saglayici), { recursive: true, mode: 0o700 });
  await ozelDizinHazirla(join(hesaplarKoku(s.veri), s.saglayici));
  await ozelDizinHazirla(dizin);
  const baglananlar: string[] = [];
  if (s.saglayici === 'claude') {
    const kaynakKok = join(s.ev, '.claude');
    for (const ad of CLAUDE_SYMLINK_LISTESI) {
      if (ASLA_BAGLANMAZ.includes(ad)) continue;
      const kaynak = join(kaynakKok, ad);
      const hedef = join(dizin, ad);
      if (!(await varMi(kaynak)) || (await varMi(hedef))) continue;
      await symlink(kaynak, hedef);
      baglananlar.push(ad);
    }
  } else {
    const yol = join(dizin, 'config.toml');
    if (!(await varMi(yol))) {
      const f = await open(yol, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        await f.writeFile(CODEX_CONFIG);
      } finally {
        await f.close();
      }
    }
  }
  return { dizin, baglananlar };
}

/**
 * Hesap dizinini siler. Yalnız `<veri>/hesaplar/<saglayici>/<id>` ve sembolik bağ olmayan dizin.
 * `rm` bağları izlemez: symlink'ler bağ olarak silinir, hedefleri (~/.claude/*) kalır.
 */
export async function hesapDiziniSil(veri: string, saglayici: EkHesapSaglayicisi, id: string): Promise<boolean> {
  const dizin = hesapDizini(veri, saglayici, id);
  if (!altindaMi(join(hesaplarKoku(veri), saglayici), dizin)) throw new Error('Dizin hesap kökü dışında');
  let bilgi;
  try {
    bilgi = await lstat(dizin);
  } catch {
    return false;
  }
  if (bilgi.isSymbolicLink() || !bilgi.isDirectory()) throw new Error('Hesap dizini sıradan bir dizin değil');
  await rm(dizin, { recursive: true, force: true });
  return true;
}

// Giriş yoklaması ve resmi çıkış (plan §9.1): yalnız CLI'nin durum komutu; token/kimlik dosyası OKUNMAZ.
// `claude auth status` ve `codex login status` giriş yoksa çıkış kodu 1 verir (22 Kas, boş dizinle doğrulandı).
// Çıktı (e-posta olabilir) saklanmaz, döndürülmez; yalnız boolean çıkar.
import type { EkHesapSaglayicisi } from '@ofis/contracts';
import { surecOrtami } from '../surec/ortam.js';
import { varsayilanCalistirici, type KomutCiktisi } from '../surec/gozlem.js';

/** Hesap klasörü ortamıyla, kabuksuz komut çalıştırıcı; testte enjekte edilir. */
export type HesapKomutu = (bin: string, args: readonly string[], ek: Readonly<Record<string, string>>) => Promise<KomutCiktisi>;

const HOME_ENV: Record<EkHesapSaglayicisi, string> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' };
const DURUM_ARGS: Record<EkHesapSaglayicisi, readonly string[]> = { claude: ['auth', 'status'], codex: ['login', 'status'] };
const CIKIS_ARGS: Record<EkHesapSaglayicisi, readonly string[]> = { claude: ['auth', 'logout'], codex: ['logout'] };

export const varsayilanHesapKomutu: HesapKomutu = (bin, args, ek) =>
  varsayilanCalistirici(surecOrtami(process.env, { ek }), 20_000)(bin, args);

export function homeOrtami(saglayici: EkHesapSaglayicisi, dizin: string): Record<string, string> {
  return { [HOME_ENV[saglayici]]: dizin };
}

export type GirisDurumu = 'acik' | 'kapali' | 'bilinmiyor';
const GIRIS_YOK = /"loggedIn"\s*:\s*false|not logged in/i;

/**
 * Oturum durumu üç değerlidir (D7 servis.ts:156): yalnız 0 + "giriş var" açık, 1 ya da "giriş yok"
 * metni kapalı sayılır. Zaman aşımı, başlatılamama ve diğer kodlar "doğrulanamadı"dır.
 * `dizin` undefined ise ek ortam verilmez: CLI kendi varsayılan dizinini kullanır (`home: varsayilan`).
 */
export async function girisDurumu(
  calistir: HesapKomutu, saglayici: EkHesapSaglayicisi, bin: string, dizin: string | undefined,
): Promise<GirisDurumu> {
  const ek = dizin === undefined ? {} : homeOrtami(saglayici, dizin);
  const c = await calistir(bin, DURUM_ARGS[saglayici], ek).catch(() => null);
  if (c === null) return 'bilinmiyor';
  if (c.kod === 1 || ((c.kod === 0) && GIRIS_YOK.test(c.cikti))) return 'kapali';
  return c.kod === 0 ? 'acik' : 'bilinmiyor';
}

/** Oturum var mı (yoklama için): yalnız doğrulanmış açık oturum. */
export async function girisVarMi(
  calistir: HesapKomutu, saglayici: EkHesapSaglayicisi, bin: string, dizin: string,
): Promise<boolean> {
  return (await girisDurumu(calistir, saglayici, bin, dizin)) === 'acik';
}

/** Resmi çıkış; başarı = komut 0 döndü. Doğrulama çağıranın işidir (`girisVarMi`). */
export async function resmiCikis(
  calistir: HesapKomutu, saglayici: EkHesapSaglayicisi, bin: string, dizin: string,
): Promise<boolean> {
  const c = await calistir(bin, CIKIS_ARGS[saglayici], homeOrtami(saglayici, dizin)).catch(() => null);
  return c !== null && c.kod === 0;
}

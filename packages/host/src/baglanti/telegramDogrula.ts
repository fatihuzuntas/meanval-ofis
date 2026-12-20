// Bot token'ını getMe ile doğrular (telegram/istemci.ts'den bağımsız). Ham gövde ve token
// hiçbir hataya ya da loga girmez; sonuç yalnız bot kimliği ve kullanıcı adıdır.
import { TELEGRAM_HEDEF_ID, type FetchSarmal } from '../ag/fetchSarmal.js';

const KULLANICI_ADI = /^[A-Za-z0-9_]{5,64}$/;
const EN_COK_BAYT = 64 * 1024;

export type BotDogrulamaSonucu = { id: number; kullaniciAdi: string } | 'reddetti' | 'erisilemedi';

function zarfOku(metin: string): Record<string, unknown> | null {
  if (metin.length > EN_COK_BAYT) return null;
  try {
    const veri = JSON.parse(metin) as unknown;
    return typeof veri === 'object' && veri !== null && !Array.isArray(veri) ? (veri as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function botDogrula(
  ag: Pick<FetchSarmal, 'cagir' | 'hedefTemelUrl'>, token: string,
): Promise<BotDogrulamaSonucu> {
  let durum: number;
  let metin: string;
  try {
    const url = `${ag.hedefTemelUrl(TELEGRAM_HEDEF_ID)}/bot${token}/getMe`;
    const yanit = await ag.cagir(url, {
      yontem: 'POST',
      basliklar: { 'content-type': 'application/json' },
      govde: '{}',
      sirHedefi: TELEGRAM_HEDEF_ID,
      urlSirlari: [token],
      zamanAsimiMs: 8000,
    });
    durum = yanit.status;
    metin = await yanit.text();
  } catch {
    return 'erisilemedi';
  }
  if (durum === 401 || durum === 404) return 'reddetti';
  if (durum === 429 || durum >= 500) return 'erisilemedi';
  const zarf = zarfOku(metin);
  if (zarf === null) return durum >= 200 && durum < 300 ? 'erisilemedi' : 'reddetti';
  if (zarf.ok !== true) return zarf.error_code === 429 ? 'erisilemedi' : 'reddetti';
  const sonuc = zarf.result;
  if (typeof sonuc !== 'object' || sonuc === null) return 'reddetti';
  const { id, is_bot: bot, username } = sonuc as Record<string, unknown>;
  if (bot !== true || typeof username !== 'string' || !KULLANICI_ADI.test(username)) return 'reddetti';
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return 'reddetti';
  return { id, kullaniciAdi: username };
}

// Telegram bağlantısının gözlenen durumu: Keychain sırları ve gelen getUpdates döngüsünün sağlığı.
// Politika kartı ve açılış günlüğü bunu gösterir; sır değeri hiçbir zaman dışarı çıkmaz.
import type { OfisYaml, TelegramBaglanti } from '@ofis/contracts';

const SOHBET = /^-?[1-9]\d{0,15}$/;
const BOT = /^[0-9]+:[a-zA-Z0-9_-]+$/;

type TelegramAyari = NonNullable<OfisYaml['telegram']>;

/** Bot ve sohbet sırları Keychain'de okunabilir ve biçimce geçerli mi. */
export async function telegramSirDurumu(
  t: Pick<TelegramAyari, 'sir' | 'sohbetSir'> | undefined,
  sirOku: (ad: string) => string | null | Promise<string | null>,
): Promise<TelegramBaglanti['sir']> {
  const oku = async (ad: string | undefined): Promise<string | null> => {
    if (!ad) return null;
    try {
      return (await sirOku(ad))?.trim() ?? null;
    } catch {
      return null;
    }
  };
  const [bot, sohbet] = await Promise.all([oku(t?.sir), oku(t?.sohbetSir)]);
  if (!bot || !BOT.test(bot)) return 'bot_yok';
  if (!sohbet || !SOHBET.test(sohbet) || !Number.isSafeInteger(Number(sohbet))) return 'sohbet_yok';
  return 'hazir';
}

/** Gelen döngüsünün son getUpdates sonucu; döngü kapalıyken "kapali". */
export class TelegramDinlemeIzi {
  #acik = false;
  #sonHata: number | null = null;
  #hatali = false;

  /** Döngü açıldı; açılış sırasında gelmiş bir hata korunur (kapandi() sıfırlar). */
  acildi(): void {
    this.#acik = true;
  }

  kapandi(): void {
    this.#acik = false;
    this.#hatali = false;
  }

  basari(): void {
    this.#hatali = false;
  }

  hata(an: number): void {
    this.#hatali = true;
    this.#sonHata = an;
  }

  ozet(): Pick<TelegramBaglanti, 'dinleme' | 'sonHata'> {
    if (!this.#acik) return { dinleme: 'kapali', sonHata: null };
    return this.#hatali ? { dinleme: 'hatali', sonHata: this.#sonHata } : { dinleme: 'dinliyor', sonHata: null };
  }
}

/** Açılış günlüğü satırı: yapılandırmada açık olsa da sır yoksa "etkin" denmez. */
export async function telegramGunlukDurumu(
  t: Pick<TelegramAyari, 'etkin' | 'sir' | 'sohbetSir'> | undefined,
  sirOku: (ad: string) => string | null | Promise<string | null>,
): Promise<string> {
  if (t?.etkin !== true) return 'kapalı (yapılandırmada açık değil)';
  const sir = await telegramSirDurumu(t, sirOku);
  if (sir === 'hazir') return 'etkin (bot ve sohbet sırları hazır)';
  return `açık ama kullanılamıyor (${sir === 'bot_yok' ? 'bot' : 'sohbet'} sırrı Keychain’de yok ya da geçersiz)`;
}

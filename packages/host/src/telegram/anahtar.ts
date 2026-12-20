// Telegram askı anahtarı: kapalıyken host, etkin yapılandırmayı `telegram` bloğu olmadan görür.
// Dinleyici, outbox, politika ve uzaktan komut bu bloğa bağlı olduğundan hepsi sessizce kapanır.
// Telefon PIN'i (`ofis.telegram.pin`) yapılandırmadan bağımsızdır; Meanval Cep onu kullanmaya devam eder.
import { TELEGRAM_ACIK, type OfisYaml } from '@ofis/contracts';
import type { ServisDikisleri } from '../baslat/tipler.js';

/** Dikiş verilmişse o (testler açabilir), yoksa sözleşmedeki anahtar. */
export function telegramAcikMi(d: Pick<ServisDikisleri, 'telegramAcik'>): boolean {
  return d.telegramAcik ?? TELEGRAM_ACIK;
}

/**
 * Kapalıyken `telegram` alanı silinmiş sığ kopya döndüren okuyucu. Aynı ham nesne için aynı kopyayı
 * verir (kimlik karşılaştıran tüketiciler, ör. Coolify servisi, değişiklik sanmasın).
 */
export function telegramGorunumu(kaynak: () => OfisYaml | null, acik: boolean): () => OfisYaml | null {
  if (acik) return kaynak;
  let sonHam: OfisYaml | null = null;
  let sonGorunum: OfisYaml | null = null;
  return () => {
    const ham = kaynak();
    if (ham === null) return null;
    if (ham !== sonHam) {
      sonHam = ham;
      if (ham.telegram === undefined) {
        sonGorunum = ham;
      } else {
        const kopya: OfisYaml = { ...ham };
        delete kopya.telegram;
        sonGorunum = kopya;
      }
    }
    return sonGorunum;
  };
}

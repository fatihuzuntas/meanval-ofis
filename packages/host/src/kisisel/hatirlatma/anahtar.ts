// İlaç askı anahtarı: kapalıyken host, etkin yapılandırmayı `kisisel.ilac` bloğu olmadan görür.
// Hatırlatma servisi, Mac/Telegram politikası, Cep "Bugün" dozları ve push planı bu bloğa bağlı olduğundan
// hepsi sessizce kapanır; RPC'ler `ilac_kapali` döner. YAML'daki blok olduğu gibi kalır.
import { ILAC_ACIK, type OfisYaml } from '@ofis/contracts';
import type { ServisDikisleri } from '../../baslat/tipler.js';

/** Dikiş verilmişse o (testler açabilir), yoksa sözleşmedeki anahtar. */
export function ilacAcikMi(d: Pick<ServisDikisleri, 'ilacAcik'>): boolean {
  return d.ilacAcik ?? ILAC_ACIK;
}

/** Kapalıyken `kisisel.ilac` silinmiş sığ kopya; aynı ham nesne için aynı kopyayı verir. */
export function ilacGorunumu(kaynak: () => OfisYaml | null, acik: boolean): () => OfisYaml | null {
  if (acik) return kaynak;
  let sonHam: OfisYaml | null = null;
  let sonGorunum: OfisYaml | null = null;
  return () => {
    const ham = kaynak();
    if (ham === null) return null;
    if (ham !== sonHam) {
      sonHam = ham;
      if (ham.kisisel?.ilac === undefined) {
        sonGorunum = ham;
      } else {
        const kisisel = { ...ham.kisisel };
        delete kisisel.ilac;
        sonGorunum = { ...ham, kisisel };
      }
    }
    return sonGorunum;
  };
}

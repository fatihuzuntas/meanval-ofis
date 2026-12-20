// Proje yaşam döngüsü (plan §4.3-§4.4, M2 kabul 10): pano + öneri motoru. Tarama 6 saatte bir;
// ilk tarama açılıştan biraz sonra (açılış anında yerel git bile çalışmaz, boş ofis sıfır süreç).
import type { ConfigYazici } from '../config/yazici.js';
import type { ConfigYukleyici } from '../config/yukleyici.js';
import type { CoolifyPaneli } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import { TARAMA_ARALIGI_MS } from '../yasam/kurallar.js';
import { YasamServisi } from '../yasam/servis.js';

export const YASAM_ILK_TARAMA_MS = 5 * 60_000;

export interface YasamKurulumu {
  db: Db;
  yazici: OlayYazici;
  ofisYamlYolu: string;
  veriDizini?: string;
  configYazici: ConfigYazici;
  /** Yükleyici yoksa (test kaynağı) servis kurulmaz; proje.* kayıtsız kalır. */
  yukleyici: ConfigYukleyici | null;
  log: (satir: string) => void;
  saat?: () => number;
  /** Proje kartının Coolify sağlığı: mevcut gözlem (baslat/m5.ts ortamlar), yeni yoklama yok. */
  coolifyGozlemi?: () => CoolifyPaneli[];
}

export function yasamKur(k: YasamKurulumu): YasamServisi | null {
  if (k.yukleyici === null) return null;
  return new YasamServisi({
    db: k.db, olaylar: k.yazici, dosyaYolu: k.ofisYamlYolu, yazici: k.configYazici, yukleyici: k.yukleyici,
    ...(k.veriDizini === undefined ? {} : { veriDizini: k.veriDizini }),
    taramaHatasi: () => k.log('yaşam taraması başarısız'),
    ...(k.saat === undefined ? {} : { simdi: k.saat }),
    ...(k.coolifyGozlemi === undefined ? {} : { coolifyGozlemi: k.coolifyGozlemi }),
  });
}

/** Gecikmeli ilk tarama + periyodik tarama; durdurucu servisi de düzenli kapatır (bekleyen geçiş yazılır). */
export function yasamTaramasiBaslat(servis: YasamServisi, log: (s: string) => void, ilkMs = YASAM_ILK_TARAMA_MS): () => Promise<void> {
  const tara = (): void => void servis.tara().catch(() => log('yaşam taraması başarısız'));
  const ilk = setTimeout(tara, ilkMs);
  ilk.unref();
  const periyot = setInterval(tara, TARAMA_ARALIGI_MS);
  periyot.unref();
  return async () => {
    clearTimeout(ilk);
    clearInterval(periyot);
    await servis.kapat();
  };
}

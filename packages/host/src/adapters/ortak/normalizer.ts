// Normalizer: seq/ts atar, çıkışta redact() çalıştırır, şema doğrular (plan §6.2).
// Redaksiyon tek noktadadır: DB'ye, IPC'ye, rapora ve Telegram'a giden her koşu olayı buradan geçer.
import {
  KosuOlayiSemasi, redactDerin,
  type KosuOlayi, type KosuOlayiGovdesi, type SaglayiciId,
} from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';

export class OlayGecersizHatasi extends Error {
  constructor(public readonly tur: string, neden: string) {
    super(`Koşu olayı reddedildi (${tur}): ${neden}`);
    this.name = 'OlayGecersizHatasi';
  }
}

export interface NormalizerSecenekleri {
  provider: SaglayiciId;
  accountId: string;
  runId: string;
  sessionId?: string;
  /** Test için saat enjeksiyonu. */
  simdi?: () => number;
}

export class Normalizer {
  private seq = 0;
  private sessionId: string | undefined;
  private readonly simdi: () => number;

  constructor(private readonly secenek: NormalizerSecenekleri) {
    this.sessionId = secenek.sessionId;
    this.simdi = secenek.simdi ?? Date.now;
  }

  /** Sağlayıcının oturum kimliği sonradan öğrenilir; sonraki olaylar onu taşır. */
  oturumAyarla(sessionId: string): void {
    this.sessionId = sessionId;
  }

  /** Gövdeyi tam `KosuOlayi`ye çevirir. Geçersizse fırlatır ve `seq` ilerlemez. */
  normalle(govde: KosuOlayiGovdesi): KosuOlayi {
    const tur = govde.type;
    if (kisiselAlanVarMi(govde)) throw new OlayGecersizHatasi(tur, 'kişisel alan taşıyan gövde');
    // Yalnız adaptörden gelen gövde redakte edilir; kimlik alanları (runId vb.) bizim, opaktır.
    const temizGovde = redactDerin(govde);
    const adayi = {
      ...(temizGovde as object),
      provider: this.secenek.provider,
      accountId: this.secenek.accountId,
      runId: this.secenek.runId,
      ...(this.sessionId === undefined ? {} : { sessionId: this.sessionId }),
      seq: this.seq,
      ts: this.simdi(),
    };
    let temiz = KosuOlayiSemasi.safeParse(adayi);
    // Seçenekli soru isteğe bağlıdır: redaksiyon bir alanı sınırın üstüne taşırsa rapor kaybolmaz, yalnız soru düşer.
    if (!temiz.success && tur === 'done' && 'soru' in adayi) {
      const sorusuz: Record<string, unknown> = { ...adayi };
      delete sorusuz['soru'];
      temiz = KosuOlayiSemasi.safeParse(sorusuz);
    }
    if (!temiz.success) throw new OlayGecersizHatasi(tur, 'şema doğrulaması başarısız');
    this.seq += 1;
    return temiz.data;
  }
}

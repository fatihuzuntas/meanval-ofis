// Sağlayıcı tablosu girdi tipi (plan §6.1). Tablo girdileri `adapters/<id>/tablo.ts` içinde yazılır,
// `saglayicilar.ts` toplar. Tip burada durur ki girdi dosyaları saglayicilar.ts'i import etmesin.
import { isAbsolute } from 'node:path';
import type { KosuOlayiGovdesi, KosuTanimi } from '@ofis/contracts';

export type CliSaglayiciId = 'claude' | 'codex' | 'agy';

/** `runtime.json` içindeki `binler` bölümünün gereken kısmı. */
export interface RuntimeBinleri {
  readonly binler: Readonly<Record<string, string | null | undefined>>;
}

/** Ham çıktı satırından çıkan olay gövdeleri; kimlik/seq/ts normalizer'da eklenir. */
export interface AyrismisOlay {
  govde: KosuOlayiGovdesi;
  /** Satır sağlayıcı oturum kimliğini verdiyse. */
  sessionId?: string;
}

export interface SaglayiciGirdisi {
  readonly id: CliSaglayiciId;
  /** Hesap klasörünü gösteren ortam değişkeni adı (yoksa null). */
  readonly homeEnv: string | null;
  /** runtime.json'dan mutlak ikili yolu; yoksa fırlatır. */
  bin(runtime: RuntimeBinleri): string;
  /** İlk koşu için argv (prompt içermez; prompt stdin'den gider). */
  headlessArgs(t: KosuTanimi): string[];
  /** `resumeSessionId` ile devam için argv. */
  resumeArgs(t: KosuTanimi): string[];
  /** Tek stdout satırını normalize olay gövdelerine çevirir; tanınmayan satır için []. */
  parseEvent(satir: string): AyrismisOlay[];
}

export function mutlakBin(runtime: RuntimeBinleri, ad: string): string {
  const yol = runtime.binler[ad];
  if (typeof yol !== 'string' || !isAbsolute(yol) || /[\r\n\0]/.test(yol)) {
    throw new Error(`runtime.json içinde '${ad}' için mutlak yol yok`);
  }
  return yol;
}

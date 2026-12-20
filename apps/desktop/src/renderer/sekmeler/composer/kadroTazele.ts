// Kadroyu ya da proje listesini değiştiren host olayları (canlı 4 bulgu 2, canlı 5 bulgu 2): yapılandırma onayı,
// etkin yapılandırma değişimi ve İş Kabul'ün yazdığı yeni proje. Gelince sayaç artar; Composer bunu `useVeri`
// anahtarına katar ve liste yeniden çekilir. Kayıt modu dönüşü `useVeri`'nin `etkin`/modRev bağımlılığıyla tazelenir.
import { useEffect, useState } from 'react';
import type { OlayDeposu } from '../../durum/olayDeposu.js';

export const KADRO_YENILEYEN_OLAYLAR: ReadonlySet<string> = new Set(['config.onayBekliyor', 'config.degisti']);
export const PROJE_YENILEYEN_OLAYLAR: ReadonlySet<string> = new Set([...KADRO_YENILEYEN_OLAYLAR, 'intake.teslim']);

export function useOlayTetigi(olaylar: OlayDeposu, turler: ReadonlySet<string>): number {
  const [tetik, setTetik] = useState(0);
  useEffect(
    () => olaylar.dinle((o) => {
      if (turler.has(o.type)) setTetik((n) => n + 1);
    }),
    [olaylar, turler],
  );
  return tetik;
}

export function useKadroTetigi(olaylar: OlayDeposu): number {
  return useOlayTetigi(olaylar, KADRO_YENILEYEN_OLAYLAR);
}

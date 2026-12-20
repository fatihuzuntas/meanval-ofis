import type { OlayYazici } from '../olayYazici.js';
import type { OutboxDeposu } from '../outbox/depo.js';
import type { OutboxPolitikasi } from '../outbox/politika.js';
import { gunlukPencere } from '../zamanlayici/gunluk.js';

export const OZET_KONUSU = 'gunluk_ozet';

export function gunlukOzetKuyrugaAl(
  depo: OutboxDeposu, politika: OutboxPolitikasi, yazici: OlayYazici, simdi: number, saat?: string,
): string | null {
  const izin = politika.izin('telegram', OZET_KONUSU);
  if (izin === null) return null;
  const pencere = gunlukPencere(simdi, izin.kabulAni, depo.sonRef('telegram', OZET_KONUSU), saat);
  if (pencere === null) return null;
  return depo.olaylaEkle(yazici, {
    channel: 'telegram', topic: OZET_KONUSU, sensitivity: 'is', policyRevision: izin.revizyon,
    dedupeKey: `${OZET_KONUSU}:${pencere.sonGun}`, refId: pencere.sonGun, payload: pencere,
  }, simdi);
}

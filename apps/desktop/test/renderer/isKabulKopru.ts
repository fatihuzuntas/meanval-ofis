// İş Kabul testleri için sahte köprü: host finans yerelliğini (intakeFinansYerel) `ofis.yetenekler` ile bildirir.
import { sahteKopru as temelKopru, type Isleyici, type SahteKopru } from './yardimci.js';

export const YENI_HOST_DURUMU = { hostVersion: '1.0.0', protocolVersion: 1, lastEventId: 0, kayitModu: false };
export const YENI_HOST_YETENEKLERI = { intakeFinansYerel: true };

export function sahteKopru(isleyiciler: Record<string, Isleyici> = {}): SahteKopru {
  return temelKopru({ 'ofis.durum': () => YENI_HOST_DURUMU, 'ofis.yetenekler': () => YENI_HOST_YETENEKLERI, ...isleyiciler });
}

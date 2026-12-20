// Sahnede odaya tıklama (öneri 7): zemin noktası hangi odada, oda hangi panel hedefine açılır. Three'siz, saf.
// Sahne yalnız hedef kimliği bildirir; etkinlik başlığı ya da kişisel içerik sahneye taşınmaz.
import { KISISEL_KURUM } from '@ofis/yerlesim';
import type { Oda, Yerlesim } from '@ofis/yerlesim';

/** Odanın açtığı panel: şimdilik yalnız Kişisel → Bugün. */
export type OdaHedefi = 'kisisel-bugun';

/** Kişisel kanadın planlama odası (ofis.yaml `odalar: - { id: planlama, kurum: kisisel }`). */
export const PLANLAMA_ODA_ID = 'planlama';

/** Tıklamayı kamera sürüklemesinden ayıran en çok imleç kayması (px). */
export const TIKLAMA_ESIGI_PX = 5;

/** Zemin noktasını içeren oda; omurga, koridor ve dışarısı null. */
export function zemindekiOda(y: Yerlesim, x: number, z: number): Oda | null {
  for (const o of y.odalar) {
    const s = o.sinir;
    if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return o;
  }
  return null;
}

/** Odanın panel hedefi. Kayıt modunda kişisel hedef yoktur (oda yerleşimde olsa bile). */
export function odaHedefi(o: Pick<Oda, 'id' | 'kurumId'>, kayitModu: boolean): OdaHedefi | null {
  if (kayitModu) return null;
  return o.kurumId === KISISEL_KURUM && o.id === PLANLAMA_ODA_ID ? 'kisisel-bugun' : null;
}

/** Basış ile bırakış arası kayma eşiği aşmadıysa tıklamadır. */
export function tiklamaMi(bas: { x: number; y: number }, birak: { x: number; y: number }, esik = TIKLAMA_ESIGI_PX): boolean {
  return Math.hypot(birak.x - bas.x, birak.y - bas.y) <= esik;
}

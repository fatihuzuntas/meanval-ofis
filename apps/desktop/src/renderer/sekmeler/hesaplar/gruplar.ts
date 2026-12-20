import type { HesapKaydiGorunumu, SimdiKotasi } from '@ofis/contracts';
import type { HesapSaglayicisi } from '../../ortak/SaglayiciLogosu.js';

export const SAGLAYICI_SIRASI: readonly HesapSaglayicisi[] = ['claude', 'codex', 'agy'];
export type SaglayiciSuzgeci = 'tumu' | HesapSaglayicisi;
export interface HesapGrubu<T> { saglayici: HesapSaglayicisi; hesaplar: T[] }

/** Sabit sağlayıcı sırası; grup içinde giriş sırası korunur; boş grup atlanır. */
export function hesaplariGrupla<T extends { saglayici: HesapSaglayicisi }>(hesaplar: readonly T[]): HesapGrubu<T>[] {
  const gruplar: HesapGrubu<T>[] = [];
  for (const saglayici of SAGLAYICI_SIRASI) {
    const ic = hesaplar.filter((h) => h.saglayici === saglayici);
    if (ic.length > 0) gruplar.push({ saglayici, hesaplar: ic });
  }
  return gruplar;
}

/** Süzgeç düğmelerindeki rozet sayıları; `tumu` toplamdır. */
export function saglayiciSayilari(hesaplar: readonly { saglayici: HesapSaglayicisi }[]): Readonly<Record<SaglayiciSuzgeci, number>> {
  const sayilar: Record<SaglayiciSuzgeci, number> = { tumu: 0, claude: 0, codex: 0, agy: 0 };
  for (const h of hesaplar) {
    sayilar[h.saglayici] += 1;
    sayilar.tumu += 1;
  }
  return sayilar;
}

/** `tumu` tüm gruplar; sağlayıcı yalnız o grup. */
export function suzgecUygula<T>(gruplar: readonly HesapGrubu<T>[], suzgec: SaglayiciSuzgeci): HesapGrubu<T>[] {
  return gruplar.filter((g) => suzgec === 'tumu' || g.saglayici === suzgec);
}

/**
 * Kartlar kota gözlemi ve hesap listesinin birleşimidir: `simdi.durum` gelmese (ya da hesabı içermese)
 * de kayıtlı hesap gözlemsiz kartla görünür; test/etiket düğmelerine ulaşılır. Kota sırası korunur.
 */
export function kayitlarlaBirlestir(kotalar: readonly SimdiKotasi[], kayitlar: readonly HesapKaydiGorunumu[]): SimdiKotasi[] {
  const bulunan = new Set(kotalar.map((k) => k.hesapId));
  const eksik = kayitlar.filter((k) => !bulunan.has(k.hesapId)).map((k): SimdiKotasi => ({
    hesapId: k.hesapId, saglayici: k.saglayici, hesapEtiketi: null, saglik: 'bilinmiyor', limitBitis: null, pencereler: [],
    source: 'yok', observedAt: null, stale: false, confidence: 'unknown',
  }));
  return [...kotalar, ...eksik];
}

import type { UyanisBosaltSonucu } from '../../telegram/gelenTipler.js';

/** Yavaş ağ yanıtı bir sonraki tikte aynı denemeden okunur. */
export function uyanisBosaltmayiKur(bosalt: (() => Promise<UyanisBosaltSonucu | undefined>) | undefined) {
  let deneme: Promise<UyanisBosaltSonucu | undefined> | undefined;
  return async (): Promise<boolean> => {
    if (!bosalt) return true;
    deneme ??= Promise.resolve().then(bosalt).finally(() => { deneme = undefined; });
    let sayac: NodeJS.Timeout | undefined;
    const sinir = new Promise<false>(coz => { sayac = setTimeout(() => coz(false), 1000); });
    try {
      const sonuc = await Promise.race([deneme, sinir]);
      return sonuc !== false && (sonuc === undefined || sonuc.tamamlandi || sonuc.atlandi !== undefined);
    } catch {
      return false;
    } finally {
      clearTimeout(sayac);
    }
  };
}

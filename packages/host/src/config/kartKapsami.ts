// Onay kartı kapsamı: onay, etkin görünümden bekleyen yapılandırmaya geçişi uygular. Kartta olmayan
// hiçbir geçiş onayla sessizce uygulanmasın diye bu geçişler karta eklenir (ör. maske şemayı bozup
// onaylı tabana dönüldüğünde serbest değişiklikler de ancak onayla gelir).
import type { OfisYaml } from '@ofis/contracts';
import { farkSiniflandir, yolMetni, type Degisiklik, type FarkSonucu } from './onayBandi.js';

function kapsiyorMu(kart: readonly string[], yol: string): boolean {
  return kart.some((k) => yol === k || yol.startsWith(`${k}.`) || k.startsWith(`${yol}.`));
}

/** Kart listesi: onay gerektirenler + onayın uygulayacağı, kartta henüz olmayan her geçiş. */
export function kartFarki(etkin: OfisYaml | null, yeni: OfisYaml, fark: FarkSonucu): FarkSonucu {
  if (etkin === null) return fark;
  const kart = fark.onayGerekli.map((d) => yolMetni(d.yol));
  const gecis = farkSiniflandir(etkin, yeni);
  const ek: Degisiklik[] = [...gecis.onayGerekli, ...gecis.serbest]
    .filter((d) => !kapsiyorMu(kart, yolMetni(d.yol)))
    .map((d) => ({ ...d, aciklama: `Onayla birlikte uygulanır: ${d.aciklama}` }));
  return { serbest: fark.serbest, onayGerekli: [...fark.onayGerekli, ...ek] };
}

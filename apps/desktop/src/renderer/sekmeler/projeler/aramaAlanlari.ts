// Proje kartı arama alanları: ad/kimlik/yol, durum adı, rozet metinleri ve canlı satırdaki alan adı.
import type { AramaAlani } from '../../ortak/arama.js';
import { DURUM_ADLARI, type PanoKarti } from './pano.js';

function alanAdi(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export function kartAramaAlanlari(k: PanoKarti, kurumAdi: string | undefined, gizli: boolean): AramaAlani[] {
  const r = k.envanter?.rozetler;
  const alanlar: AramaAlani[] = [
    k.ad, k.id, k.repo, k.yol, kurumAdi, k.durum === 'haric' ? 'Hariç' : DURUM_ADLARI[k.durum],
    k.yerel ? 'Yerel' : 'Uzak', k.hassas ? 'Hassas' : null, k.gitYok ? 'Git yok' : null,
    r?.kurumEtiketi, gizli ? r?.rolEtiketi : r?.sahiplik, gizli ? null : r?.katkiEtiketi,
  ];
  if (!gizli) for (const b of k.canli?.baglantilar ?? []) alanlar.push(alanAdi(b.url));
  return alanlar;
}

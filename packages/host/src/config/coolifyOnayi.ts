// Coolify paneli bağı projenin Claude koşusuna panelin yazma anahtarını verir; dış düzenlemede onaylıdır.
import type { OfisYaml } from '@ofis/contracts';
import type { FarkYolu } from './etkinDeger.js';

/** Onay gerekiyorsa açıklama döner: bağ eklenir/değişirse ya da bağlı projenin kurumu değişirse. Kaldırma serbesttir. */
export function coolifyBagiOnayi(yol: FarkYolu, onceki: unknown, sonraki: unknown, yeni: OfisYaml): string | undefined {
  const id = yol[1];
  if (yol[0] !== 'projeler' || typeof id !== 'string') return undefined;
  if (yol.length === 5 && yol[2] === 'canli' && yol[3] === 'coolify' && yol[4] === 'panel' && typeof sonraki === 'string') {
    return `Projeye Coolify paneli bağlandı: ${sonraki} (yazma anahtarı Claude koşusuna verilir)`;
  }
  const panel = yeni.projeler?.[id]?.canli?.coolify?.panel;
  if (yol.length === 3 && yol[2] === 'kurum' && onceki !== sonraki && panel !== undefined) {
    return `Coolify paneli (${panel}) bağlı projenin kurumu değişti: "${String(onceki)}" → "${String(sonraki)}"`;
  }
  return undefined;
}

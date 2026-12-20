// 120 satırlık sahte GitHub envanteri (plan §22.5 dağılımı; adlar uydurma, gerçek repo yok).
import type { UzakKaynak } from '../../src/index.js';

type Durum = UzakKaynak['effectiveState'];

// Ek keşif sayımı: yerel eşleşen 25 (10 aktif, 5 geçici, 10 beklemede); uzak 95.
const DAGILIM: Array<[Durum, boolean, number]> = [
  ['aktif', true, 10], ['gecici', true, 5], ['beklemede', true, 10],
  ['aktif', false, 3], ['beklemede', false, 15], ['arsiv', false, 65], ['haric', false, 12],
];

const KURUM_DONGUSU: Array<string | null> = ['ark', 'selvi', 'atlas', null, 'meanval', 'meanval', 'meanval', 'meanval', 'meanval', 'meanval'];

export function sahteEnvanter(): UzakKaynak[] {
  const satirlar: UzakKaynak[] = [];
  let n = 0;
  for (const [durum, yerel, adet] of DAGILIM) {
    for (let i = 0; i < adet; i++, n++) {
      const no = String(n + 1).padStart(3, '0');
      satirlar.push({
        id: `ornek-sahip/repo-${no}`,
        projeId: yerel ? `yerel-${no}` : null,
        effectiveState: durum,
        kurumId: KURUM_DONGUSU[n % KURUM_DONGUSU.length] ?? null,
      });
    }
  }
  return satirlar;
}

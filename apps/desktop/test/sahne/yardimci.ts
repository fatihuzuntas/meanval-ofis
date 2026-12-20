// Sahne testleri için geniş fixture (v4 §26.5 kabulü): önerilen ofis (30 yerel proje, beş kurum)
// + 120 satırlık sahte GitHub envanteri. Adlar uydurma; gerçek repo ya da ağ yok.
import { envanterdenUzakProjeler, onerilenOfis } from '@ofis/yerlesim';
import type { LayoutGirdisi, UzakKaynak } from '@ofis/yerlesim';

type Durum = UzakKaynak['effectiveState'];

// Yerel eşleşen 25 satır YAML'dan gelir (çift sayılmaz); uzak 95: 3 aktif, 15 beklemede, 65 arşiv, 12 hariç.
const DAGILIM: Array<[Durum, boolean, number]> = [
  ['aktif', true, 10], ['gecici', true, 5], ['beklemede', true, 10],
  ['aktif', false, 3], ['beklemede', false, 15], ['arsiv', false, 65], ['haric', false, 12],
];
const KURUMLAR: Array<string | null> = ['ark', 'selvi', 'atlas', null, 'meanval', 'meanval', 'meanval'];

export function sahteEnvanter(): UzakKaynak[] {
  const satirlar: UzakKaynak[] = [];
  let n = 0;
  for (const [durum, yerel, adet] of DAGILIM) {
    for (let i = 0; i < adet; i++, n++) {
      const no = String(n + 1).padStart(3, '0');
      satirlar.push({ id: `ornek/repo-${no}`, projeId: yerel ? `yerel-${no}` : null, effectiveState: durum, kurumId: KURUMLAR[n % KURUMLAR.length] ?? null });
    }
  }
  return satirlar;
}

export function genisFixture(): LayoutGirdisi {
  const g = onerilenOfis();
  return { ...g, projeler: [...g.projeler, ...envanterdenUzakProjeler(sahteEnvanter())] };
}

/**
 * Prestij düzeni büyüme senaryosu (packages/yerlesim/test/yardimci/senaryo.ts ile aynı): dört prestijli + bir
 * prestijsiz kurum, Kişisel iki oda; n aktif proje.
 */
export function onekliSenaryo(n: number): LayoutGirdisi {
  const kurumlar: LayoutGirdisi['kurumlar'] = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, ad: `Kurum ${i}`, prestijli: i < 4, amblem: `k${i}` })),
    { id: 'kisisel', ad: 'Kişisel' },
  ];
  const odalar: LayoutGirdisi['odalar'] = [
    { id: 'yonetim', ad: 'GM' }, { id: 'beyin', ad: 'Beyin' },
    { id: 'kariyer', ad: 'Kariyer', kurum: 'kisisel' }, { id: 'planlama', ad: 'Planlama', kurum: 'kisisel' },
    ...kurumlar.slice(0, 5).map((k) => ({ id: `${k.id}-a`, ad: 'A', kurum: k.id })),
  ];
  const calisanlar: LayoutGirdisi['calisanlar'] = [
    { id: 'genel-mudur', oda: 'yonetim', tur: 'yonetim' }, { id: 'b1', oda: 'beyin' }, { id: 'b2', oda: 'beyin' },
    { id: 'is-bulma', oda: 'kariyer' }, { id: 'asistan', oda: 'planlama' },
  ];
  const projeler: LayoutGirdisi['projeler'] = [];
  for (let i = 0; i < n; i++) projeler.push({ id: `a-${i}`, kurum: `k${i % 5}`, durum: 'aktif' });
  for (let i = 0; i < Math.ceil(n / 10); i++) projeler.push({ id: `g-${i}`, kurum: `k${i % 5}`, durum: 'gecici' });
  for (let i = 0; i < Math.ceil(n / 4); i++) projeler.push({ id: `s-${i}`, kurum: `k${i % 5}`, durum: 'beklemede' });
  for (let i = 0; i < n * 2; i++) projeler.push({ id: `r-${i}`, kurum: `k${i % 5}`, durum: 'arsiv', uzak: true });
  return { kurumlar, odalar, calisanlar, projeler };
}

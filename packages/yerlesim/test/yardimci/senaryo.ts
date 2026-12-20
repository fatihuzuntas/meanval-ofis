// Prestij düzeni büyüme senaryosu: dört prestijli + bir prestijsiz kurum, Kişisel iki oda; n aktif proje.
import type { CalisanGirdisi, KurumGirdisi, LayoutGirdisi, OdaGirdisi, ProjeGirdisi } from '../../src/index.js';

export function onekliSenaryo(n: number): LayoutGirdisi {
  const kurumlar: KurumGirdisi[] = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, ad: `Kurum ${i}`, prestijli: i < 4, amblem: `k${i}` })),
    { id: 'kisisel', ad: 'Kişisel' },
  ];
  const odalar: OdaGirdisi[] = [
    { id: 'yonetim', ad: 'GM' }, { id: 'beyin', ad: 'Beyin' },
    { id: 'kariyer', ad: 'Kariyer', kurum: 'kisisel' }, { id: 'planlama', ad: 'Planlama', kurum: 'kisisel' },
    ...kurumlar.slice(0, 5).map((k) => ({ id: `${k.id}-a`, ad: 'A', kurum: k.id })),
  ];
  const calisanlar: CalisanGirdisi[] = [
    { id: 'genel-mudur', oda: 'yonetim', tur: 'yonetim' }, { id: 'b1', oda: 'beyin' }, { id: 'b2', oda: 'beyin' },
    { id: 'is-bulma', oda: 'kariyer' }, { id: 'asistan', oda: 'planlama' },
  ];
  const projeler: ProjeGirdisi[] = [];
  for (let i = 0; i < n; i++) projeler.push({ id: `a-${i}`, kurum: `k${i % 5}`, durum: 'aktif' });
  for (let i = 0; i < Math.ceil(n / 10); i++) projeler.push({ id: `g-${i}`, kurum: `k${i % 5}`, durum: 'gecici' });
  for (let i = 0; i < Math.ceil(n / 4); i++) projeler.push({ id: `s-${i}`, kurum: `k${i % 5}`, durum: 'beklemede' });
  for (let i = 0; i < n * 2; i++) projeler.push({ id: `r-${i}`, kurum: `k${i % 5}`, durum: 'arsiv', uzak: true });
  return { kurumlar, odalar, calisanlar, projeler };
}

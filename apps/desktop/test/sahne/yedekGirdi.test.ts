// Canlı sahnenin yedek girdisi nötr: host girdisi gelmeden (ya da genel müdürsüz) kurgusal kurum/proje çizilmez;
// demo yolu tohum ofisle oynamaya devam eder.
import { onerilenOfis } from '@ofis/yerlesim';
import { expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';

const odaKimlikleri = (d: SahneDenetcisi): string[] => d.yerlesim.odalar.map((o) => o.id);

it('girdi verilmeyen canlı sahne nötr yedekle kurulur; proje odası ve kurgusal kurum yok', () => {
  const d = new SahneDenetcisi({ kayitModu: false });
  const kimlikler = odaKimlikleri(d);
  expect(kimlikler.some((k) => k.includes('ark') || k.includes('selvi') || k.includes('atlas'))).toBe(false);
  expect(d.yerlesim.kanatlar.map((k) => k.id).some((k) => ['ark', 'selvi', 'atlas'].includes(k))).toBe(false);
  // Host girdisi genel müdürsüzse yine nötr yedek.
  const g = onerilenOfis();
  d.girdiAyarla({ ...g, calisanlar: g.calisanlar.filter((c) => c.tur !== 'yonetim') });
  expect(odaKimlikleri(d)).toEqual(kimlikler);
  d.birak();
});

it('host girdisi gelince yedek bırakılır; açıkça verilen girdi/yedekGirdi hâlâ kullanılır', () => {
  const d = new SahneDenetcisi({ kayitModu: false });
  const bos = odaKimlikleri(d);
  d.girdiAyarla(onerilenOfis());
  expect(odaKimlikleri(d).length).toBeGreaterThan(bos.length);
  d.birak();
  const t = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
  expect(odaKimlikleri(t).length).toBeGreaterThan(bos.length);
  t.birak();
});

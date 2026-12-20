// Bulgu 7 renderer ucu: kayıt modunda kişisel odalar süzülünce süit (Toplantı Odası) ayak izi nötr ölçüyle korunur;
// tohum/demo yolu ölçüyü süzgeçten önce alır, canlı yol host'un ölçüsünü `layout`'a geçirir.
import { KISISEL_KURUM, TOPLANTI_ODA_ID, onerilenOfis, suitOdaDolulugu } from '@ofis/yerlesim';
import type { LayoutGirdisi, Yerlesim } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { kayitGirdisi } from '../../src/renderer/sahne/mantik/kayitGirdisi.js';

/** Tohum + üçüncü dolu kişisel oda: süit genişliğini kişisel odaların toplamı belirler. */
function ucOdali(): LayoutGirdisi {
  const g = onerilenOfis();
  return {
    ...g,
    odalar: [...g.odalar, { id: 'saglik', ad: 'Sağlık', kurum: KISISEL_KURUM }],
    calisanlar: [...g.calisanlar, { id: 'saglik-asistani', oda: 'saglik' }],
  };
}

const sinirlar = (y: Yerlesim) =>
  new Map(y.odalar.filter((o) => o.kurumId !== KISISEL_KURUM).map((o) => [o.id, o.sinir]));

function yerlesim(g: LayoutGirdisi, kayitModu: boolean): Yerlesim {
  const d = new SahneDenetcisi({ kayitModu });
  d.girdiAyarla(g);
  const y = d.yerlesim;
  d.birak();
  return y;
}

describe('süit ölçüsü renderer ucu (bulgu 7)', () => {
  it('kayitGirdisi ölçüyü süzgeçten önce alır; host ölçüsü varsa onu korur', () => {
    const g = ucOdali();
    const olcu = suitOdaDolulugu(g);
    expect(olcu).toHaveLength(3);
    const k = kayitGirdisi(g, true);
    expect(k.odalar.some((o) => o.kurum === KISISEL_KURUM)).toBe(false);
    expect(k.suitOdaDolulugu).toEqual(olcu);
    expect(kayitGirdisi({ ...g, suitOdaDolulugu: [9] }, true).suitOdaDolulugu).toEqual([9]);
  });

  it('3 dolu kişisel odada kayıt modu odaları ve Toplantı Odası\'nı normal modla aynı yerde kurar', () => {
    const normal = yerlesim(ucOdali(), false);
    const kayit = yerlesim(ucOdali(), true);
    expect(kayit.odalar.some((o) => o.kurumId === KISISEL_KURUM)).toBe(false);
    const n = sinirlar(normal);
    for (const [id, s] of sinirlar(kayit)) if (id !== TOPLANTI_ODA_ID) expect(s, id).toEqual(n.get(id));
    expect(kayit.sinirlar).toEqual(normal.sinirlar);
  });
});

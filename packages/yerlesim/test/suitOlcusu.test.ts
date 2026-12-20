// Astra bulgu 7: kayıt modunda kişisel odalar girdiden süzülünce Toplantı Odası ayak izini nötr ölçüden
// (`suitOdaDolulugu`: süit güney odası başına oturan sayısı; ad/kimlik yok) kurar; plan iki modda aynı kalır.
import { describe, expect, it } from 'vitest';
import { KISISEL_KURUM, TOPLANTI_ODA_ID, layout, onerilenOfis, suitOdaDolulugu } from '../src/index.js';
import type { LayoutGirdisi, Oda, Yerlesim } from '../src/index.js';

/** Tohum + üçüncü dolu kişisel oda: süit genişliğini kişisel odaların toplamı belirler. */
function ucOdali(): LayoutGirdisi {
  const g = onerilenOfis();
  return {
    ...g,
    odalar: [...g.odalar, { id: 'saglik', ad: 'Sağlık', kurum: KISISEL_KURUM }],
    calisanlar: [...g.calisanlar, { id: 'saglik-asistani', oda: 'saglik' }],
  };
}

/** Host `kisiselSuz` gibi: kişisel kurum, odaları ve o odalardaki çalışanlar girdiden çıkar. */
function suz(g: LayoutGirdisi): LayoutGirdisi {
  const odalar = new Set(g.odalar.filter((o) => o.kurum === KISISEL_KURUM).map((o) => o.id));
  return {
    kurumlar: g.kurumlar.filter((k) => k.id !== KISISEL_KURUM),
    odalar: g.odalar.filter((o) => !odalar.has(o.id)),
    calisanlar: g.calisanlar.filter((c) => !odalar.has(c.oda)),
    projeler: g.projeler.filter((p) => p.kurum !== KISISEL_KURUM),
  };
}

const kur = (g: LayoutGirdisi, kayitModu: boolean, suitOdaDolulugu?: readonly number[]): Yerlesim =>
  layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu, suitOdaDolulugu });

const kisiselMi = (o: Oda): boolean => o.kurumId === KISISEL_KURUM;
const sinirlar = (y: Yerlesim) =>
  new Map(y.odalar.filter((o) => !kisiselMi(o) && o.id !== TOPLANTI_ODA_ID).map((o) => [o.id, o.sinir]));

describe('süit ölçüsü (bulgu 7)', () => {
  it('kişisel odaları süzülmüş girdide nötr ölçüyle Toplantı Odası ve tüm odalar normal modla aynı yerde', () => {
    const normal = kur(ucOdali(), false);
    const kisisel = normal.odalar.filter(kisiselMi);
    expect(kisisel).toHaveLength(3);
    const k = kur(suz(ucOdali()), true, kisisel.map((o) => o.oturanlar.length));
    expect(sinirlar(k)).toEqual(sinirlar(normal));
    expect(k.sinirlar).toEqual(normal.sinirlar);
    expect(k.yanBina).toEqual(normal.yanBina);
    const t = k.odalar.find((o) => o.id === TOPLANTI_ODA_ID);
    expect(t?.sinir).toEqual({
      x0: Math.min(...kisisel.map((o) => o.sinir.x0)), z0: kisisel[0]?.sinir.z0,
      x1: Math.max(...kisisel.map((o) => o.sinir.x1)), z1: kisisel[0]?.sinir.z1,
    });
  });

  it('ölçü normal modda da süiti en az o genişliğe açar; ölçüsüz eski davranış korunur', () => {
    const normal = kur(ucOdali(), false);
    const olcu = normal.odalar.filter(kisiselMi).map((o) => o.oturanlar.length);
    expect(sinirlar(kur(ucOdali(), false, olcu))).toEqual(sinirlar(normal));
    expect(kur(ucOdali(), true).odalar.find((o) => o.patron)?.sinir).toEqual(normal.odalar.find((o) => o.patron)?.sinir);
  });

  it('suitOdaDolulugu süzülmemiş girdiden kişisel oda başına oturan sayısını verir (ad/kimlik yok)', () => {
    const normal = kur(ucOdali(), false);
    const olcu = suitOdaDolulugu(ucOdali());
    expect(olcu).toEqual(normal.odalar.filter(kisiselMi).map((o) => o.oturanlar.length));
    expect(sinirlar(kur(suz(ucOdali()), true, olcu))).toEqual(sinirlar(normal));
    expect(suitOdaDolulugu(suz(ucOdali()))).toEqual([]);
  });

  it('geçersiz ölçü değerleri (negatif, kesirli, sonsuz) yok sayılır; yerleşim deterministik', () => {
    const g = suz(ucOdali());
    const temel = kur(g, true);
    expect(sinirlar(kur(g, true, [-3, Number.NaN, Number.POSITIVE_INFINITY]))).toEqual(sinirlar(temel));
    expect(kur(g, true, [2, 2, 1])).toEqual(kur(g, true, [2, 2, 1]));
  });
});

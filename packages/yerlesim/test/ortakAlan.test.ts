// Ortak alan bloğu (22 Kas 2026): Yeni İş hazır podları ve Bekleme Salonu dekoru.
import { describe, expect, it } from 'vitest';
import {
  GM_ID, YENI_IS_MIN_MASA, envanterdenUzakProjeler, komsulukKur, layout, onerilenOfis, salonDekorlari, yolBul,
} from '../src/index.js';
import type { Dikdortgen, LayoutGirdisi, YanBolge, Yerlesim } from '../src/index.js';
import { sahteEnvanter } from './yardimci/envanter.js';

const kur = (g: LayoutGirdisi): Yerlesim => layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
const kesisim = (a: Dikdortgen, b: Dikdortgen) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));
const icinde = (d: Dikdortgen, s: Dikdortgen) => d.x0 >= s.x0 - 1e-6 && d.x1 <= s.x1 + 1e-6 && d.z0 >= s.z0 - 1e-6 && d.z1 <= s.z1 + 1e-6;

function bolge(y: Yerlesim, id: YanBolge['id']): YanBolge {
  const b = y.yanBina.bolgeler.find((r) => r.id === id);
  if (!b) throw new Error(id);
  return b;
}

describe('Yeni İş / Geçici Ofis', () => {
  it('boşken en az üç hazır pod: sahipsiz koltuk yerleri, bölgenin içinde, GM\'den yol var', () => {
    const g = onerilenOfis();
    const y = kur({ ...g, projeler: g.projeler.filter((p) => p.durum !== 'gecici') });
    const gecici = bolge(y, 'gecici');
    expect(gecici).toMatchObject({ ad: 'Yeni İş / Geçici Ofis', bos: true });
    expect(y.yanBina.podlar).toHaveLength(0);
    expect(y.yanBina.hazirPodlar).toHaveLength(YENI_IS_MIN_MASA);
    const gm = y.yerler.find((r) => r.sahip === GM_ID);
    if (!gm) throw new Error('GM yok');
    const k = komsulukKur(y.navGraph);
    for (const p of y.yanBina.hazirPodlar) {
      expect(icinde(p.sinir, gecici.sinir), p.id).toBe(true);
      const yer = y.yerler.find((r) => r.id === p.yerId);
      expect(yer).toMatchObject({ tur: 'pod-koltuk', bolge: 'gecici', sahip: null, projeId: null, dugum: p.yerId });
      expect(yolBul(y.navGraph, gm.dugum, p.yerId, k), p.id).not.toBeNull();
    }
  });

  it('dolu podlara ek olarak her zaman tam üç hazır pod; podlar ve boş hücre dekoru çakışmaz', () => {
    for (const ek of [0, 1, 4, 9]) {
      const g = onerilenOfis();
      for (let i = 0; i < ek; i++) g.projeler.push({ id: `ek-${i}`, durum: 'gecici', kurum: 'meanval' });
      const y = kur(g);
      expect(y.yanBina.podlar).toHaveLength(5 + ek);
      expect(y.yanBina.hazirPodlar.map((p) => p.id)).toEqual(['pod:hazir:0', 'pod:hazir:1', 'pod:hazir:2']);
      const gecici = bolge(y, 'gecici');
      const hepsi = [
        ...y.yanBina.podlar, ...y.yanBina.hazirPodlar,
        ...y.yanBina.dekorlar.filter((d) => d.id.startsWith('gecici-dekor:')),
      ];
      hepsi.forEach((a, i) => {
        expect(icinde(a.sinir, gecici.sinir), a.id).toBe(true);
        for (const b of hepsi.slice(i + 1)) expect(kesisim(a.sinir, b.sinir), `${a.id} ∩ ${b.id}`).toBe(0);
      });
    }
  });
});

describe('Bekleme Salonu dekoru', () => {
  const g = onerilenOfis();
  const y = kur({ ...g, projeler: [...g.projeler, ...envanterdenUzakProjeler(sahteEnvanter())] });
  const salon = bolge(y, 'salon');

  it('dekor salonun içinde, kendi aralarında ve salon mobilyasıyla çakışmasız; arşiv salonun hemen güneyinde', () => {
    const { kanepeGruplari, kartliklar, kahveKosesi } = y.yanBina;
    const dekorlar = y.yanBina.dekorlar.filter((d) => d.id.startsWith('salon-dekor:'));
    expect(dekorlar.length).toBeGreaterThan(0);
    expect(new Set(dekorlar.map((d) => d.tur)).size).toBeGreaterThanOrEqual(3);
    const mobilya = [...kanepeGruplari, ...kartliklar];
    dekorlar.forEach((d, i) => {
      expect(icinde(d.sinir, salon.sinir), d.id).toBe(true);
      expect(d.x).toBeCloseTo((d.sinir.x0 + d.sinir.x1) / 2);
      for (const e of dekorlar.slice(i + 1)) expect(kesisim(d.sinir, e.sinir), `${d.id} ∩ ${e.id}`).toBe(0);
      for (const m of mobilya) expect(kesisim(d.sinir, m.sinir), `${d.id} ∩ ${m.id}`).toBe(0);
      const kk = kahveKosesi;
      expect(kk.x > d.sinir.x0 && kk.x < d.sinir.x1 && kk.z > d.sinir.z0 && kk.z < d.sinir.z1, d.id).toBe(false);
    });
    expect(bolge(y, 'arsiv').sinir.z0).toBe(salon.sinir.z1);
  });

  it('salon tabanında dev boş halı kalmaz: en alttaki öğeden salon sonuna ≤ 4,2 m', () => {
    const { dekorlar, kanepeGruplari, kartliklar } = y.yanBina;
    const enAlt = Math.max(...[...dekorlar, ...kanepeGruplari, ...kartliklar].map((d) => d.sinir.z1));
    expect(salon.sinir.z1 - enAlt).toBeLessThanOrEqual(4.2);
  });

  it('salonDekorlari: deterministik, dar şeride bitki, alan yoksa boş', () => {
    const alan = { x0: 0, z0: 0, x1: 12.1, z1: 9 };
    expect(salonDekorlari(alan, 3)).toEqual(salonDekorlari(alan, 3));
    expect(salonDekorlari(alan, 3).filter((d) => d.tur !== 'bitki')).toHaveLength(6);
    // Dar şerit: ~1,4 m arayla bitki sırası (12,1 m'de 9 bitki), 1,8 m'yi aşan şeritte iki sıra.
    expect(salonDekorlari({ x0: 0, z0: 0, x1: 12.1, z1: 1.2 }, 3).map((d) => d.tur)).toEqual(Array.from({ length: 9 }, () => 'bitki'));
    expect(salonDekorlari({ x0: 0, z0: 0, x1: 12.1, z1: 2.4 }, 3)).toHaveLength(18);
    expect(salonDekorlari({ x0: 0, z0: 0, x1: 12.1, z1: 0.5 }, 3)).toEqual([]);
  });
});

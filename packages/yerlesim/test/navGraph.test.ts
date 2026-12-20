import { describe, expect, it } from 'vitest';
import { GM_ID, envanterdenUzakProjeler, komsulukKur, layout, onerilenOfis, yolBul, yurumeSuresiMs } from '../src/index.js';
import type { Dikdortgen, NavGraph, Nokta, Yerlesim } from '../src/index.js';
import { sahteEnvanter } from './yardimci/envanter.js';
import { onekliSenaryo } from './yardimci/senaryo.js';

function kur(): Yerlesim {
  const g = onerilenOfis();
  return layout(g.kurumlar, g.odalar, g.calisanlar, [...g.projeler, ...envanterdenUzakProjeler(sahteEnvanter())]);
}

/** İki doğru parçası birbirini kesiyor mu (uç noktada değmek dahil, 1 mm tolerans). */
function kesisir(a: Nokta, b: Nokta, c: Nokta, d: Nokta): boolean {
  const yon = (p: Nokta, q: Nokta, r: Nokta) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const e = 1e-6;
  const d1 = yon(c, d, a);
  const d2 = yon(c, d, b);
  const d3 = yon(a, b, c);
  const d4 = yon(a, b, d);
  return ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e));
}

/** Podun kapalı cam kenarları: kuzey, güney, doğu (batı yüzü omurgaya açık). */
function podCamlari(s: Dikdortgen): Array<[Nokta, Nokta]> {
  return [
    [{ x: s.x0, z: s.z0 }, { x: s.x1, z: s.z0 }],
    [{ x: s.x0, z: s.z1 }, { x: s.x1, z: s.z1 }],
    [{ x: s.x1, z: s.z0 }, { x: s.x1, z: s.z1 }],
  ];
}

function kenarVarMi(graf: NavGraph, a: string, b: string): boolean {
  return graf.kenarlar.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
}

describe('navGraph + Dijkstra', () => {
  const y = kur();
  const graf = y.navGraph;
  const komsuluk = komsulukKur(graf);
  const gmYeri = y.yerler.find((r) => r.sahip === GM_ID);
  if (!gmYeri) throw new Error('GM yeri yok');

  it('her kenar tanımlı düğümleri bağlar, uzunluk öklidyen', () => {
    const konum = new Map(graf.dugumler.map((d) => [d.id, d]));
    expect(konum.size).toBe(graf.dugumler.length);
    for (const e of graf.kenarlar) {
      const a = konum.get(e.a);
      const b = konum.get(e.b);
      expect(a && b).toBeTruthy();
      if (a && b) expect(e.uzunluk).toBeCloseTo(Math.hypot(a.x - b.x, a.z - b.z), 1);
    }
  });

  it('GM koltuğundan her karakter yerine ve her teslim noktasına yol var; yollar yalnız kenarlardan', () => {
    const hedefler = [
      ...y.yerler.filter((r) => r.sahip !== null || r.tur === 'okuma').map((r) => r.dugum),
      ...y.odalar.map((o) => o.teslimDugumu),
      ...y.yanBina.bolgeler.map((b) => b.kapiDugumu),
    ];
    for (const h of hedefler) {
      const yol = yolBul(graf, gmYeri.dugum, h, komsuluk);
      expect(yol, h).not.toBeNull();
      if (!yol) continue;
      expect(yol.dugumler[0]).toBe(gmYeri.dugum);
      expect(yol.dugumler.at(-1)).toBe(h);
      for (let i = 1; i < yol.dugumler.length; i++) {
        expect(kenarVarMi(graf, yol.dugumler[i - 1] ?? '', yol.dugumler[i] ?? '')).toBe(true);
      }
    }
  });

  it('GM koltuğundan geçici poda giden yol satır koridorunun doğu ucundan ve ortak alan omurgasından geçer', () => {
    const pod = y.yerler.find((r) => r.tur === 'pod-koltuk');
    const yol = pod && yolBul(graf, gmYeri.dugum, pod.dugum, komsuluk);
    expect(yol?.dugumler).toEqual(expect.arrayContaining(['koridor:0:dogu', 'omurga:giris:0', 'bolge-kapi:gecici']));
    expect(yol && yurumeSuresiMs(yol)).toBeGreaterThan(0);
  });

  it('alt satırdaki koltuktan arşive, salona ve kahve köşesine yol kendi satır koridorunun doğu ucundan geçer', () => {
    const sso = y.yerler.find((r) => r.sahip === 'ark-sso');
    if (!sso) throw new Error('ark-sso yok');
    const satir = y.kanatlar.find((k) => k.id === sso.kanatId)?.satir ?? 0;
    expect(satir).toBeGreaterThan(0);
    for (const hedef of ['bolge-kapi:arsiv', 'bolge-kapi:salon', 'yer:ortak:arsiv:okuma']) {
      const yol = yolBul(graf, sso.dugum, hedef, komsuluk);
      expect(yol?.dugumler, hedef).toEqual(expect.arrayContaining([`koridor:${satir}:dogu`, `omurga:giris:${satir}`]));
    }
    // Kahve köşesine salon kapısından gidilir; köşe salonun içinde.
    const salon = y.yanBina.bolgeler.find((b) => b.id === 'salon');
    const kk = y.yanBina.kahveKosesi;
    expect(salon && kk.x > salon.sinir.x0 && kk.x < salon.sinir.x1 && kk.z > salon.sinir.z0 && kk.z < salon.sinir.z1).toBe(true);
  });

  it('batı omurgası satırları batı ucundan zincirler; batı kanadından GM yürüyüşü binayı dolaşmaz', () => {
    const satirSayisi = Math.max(...y.kanatlar.map((k) => k.satir)) + 1;
    expect(satirSayisi).toBeGreaterThan(1);
    for (let r = 1; r < satirSayisi; r++) expect(kenarVarMi(graf, `koridor:${r - 1}:bati`, `koridor:${r}:bati`), `satır ${r}`).toBe(true);
    const gm = y.odalar.find((o) => o.gm);
    if (!gm) throw new Error('GM yok');
    const teslim = graf.dugumler.find((d) => d.id === gm.teslimDugumu);
    // Her koltuktan GM teslim noktasına yol, batı omurgası (x = 1,2) üzerinden giden güzergâhın en çok 18 m (oda içi:
    // yaslanmış geniş odada sıra koridoru doğu duvarında, ve koridor payı) fazlası. GM patron süitinin doğusunda olduğundan ölçü Manhattan değil batı güzergâhıdır.
    for (const r of y.yerler.filter((q) => q.tur === 'koltuk')) {
      const yol = yolBul(graf, r.dugum, gm.teslimDugumu, komsuluk);
      const batiYolu = teslim ? Math.abs(r.z - teslim.z) + Math.abs(r.x - 1.2) + Math.abs(teslim.x - 1.2) : 0;
      expect(yol?.uzunluk ?? Infinity, r.id).toBeLessThanOrEqual(batiYolu + 18);
    }
    // Son satırın en batıdaki koltuğu GM'ye batı omurgasından gider.
    const sonSatir = satirSayisi - 1;
    const sonKanatlar = new Set(y.kanatlar.filter((k) => k.satir === sonSatir).map((k) => k.id));
    const bati = y.yerler.filter((r) => r.tur === 'koltuk' && r.kanatId !== null && sonKanatlar.has(r.kanatId))
      .sort((a, b) => a.x - b.x)[0];
    const yol = bati && yolBul(graf, bati.dugum, gm.teslimDugumu, komsuluk);
    expect(yol?.dugumler).toEqual(expect.arrayContaining(['koridor:0:bati']));
  });

  it('hiçbir navGraph kenarı kapalı pod camını kesmez (tohum ve büyüme senaryoları)', () => {
    const g = onerilenOfis();
    const ekli = { ...g, projeler: [...g.projeler, ...Array.from({ length: 9 }, (_, i) => ({ id: `ek-${i}`, durum: 'gecici' as const, kurum: 'meanval' }))] };
    const senaryolar = [y, layout(ekli.kurumlar, ekli.odalar, ekli.calisanlar, ekli.projeler), ...[10, 100].map((n) => {
      const s = onekliSenaryo(n);
      return layout(s.kurumlar, s.odalar, s.calisanlar, s.projeler);
    })];
    for (const z of senaryolar) {
      const konum = new Map(z.navGraph.dugumler.map((d) => [d.id, d]));
      const camlar = [...z.yanBina.podlar, ...z.yanBina.hazirPodlar].flatMap((p) => podCamlari(p.sinir).map((c) => ({ id: p.id, c })));
      expect(camlar.length).toBeGreaterThanOrEqual(9);
      for (const e of z.navGraph.kenarlar) {
        const a = konum.get(e.a);
        const b = konum.get(e.b);
        if (!a || !b) throw new Error('kenar ucu yok');
        for (const { id, c } of camlar) expect(kesisir(a, b, c[0], c[1]), `${e.a} – ${e.b} ∩ ${id}`).toBe(false);
      }
      // Her pod koltuğuna yol hâlâ var.
      const k = komsulukKur(z.navGraph);
      const gm = z.yerler.find((r) => r.sahip === GM_ID);
      for (const r of z.yerler.filter((q) => q.tur === 'pod-koltuk')) expect(gm && yolBul(z.navGraph, gm.dugum, r.dugum, k), r.id).toBeTruthy();
    }
  });

  it('her satır koridoru omurgaya tek kenarla bağlı; geçit düğümü yok', () => {
    expect(graf.dugumler.some((d) => d.id.startsWith('gecit') || d.id === 'yan:giris')).toBe(false);
    for (const k of y.kanatlar) {
      expect(kenarVarMi(graf, `koridor:${k.satir}:dogu`, `omurga:giris:${k.satir}`)).toBe(true);
    }
  });

  it('oda içi: koltuk → sıra → kapı → teslim → koridor', () => {
    const buyume = y.odalar.find((o) => o.id === 'buyume');
    const seo = y.yerler.find((r) => r.sahip === 'seo-geo');
    if (!buyume || !seo) throw new Error('tohum eksik');
    const yol = yolBul(graf, seo.dugum, buyume.teslimDugumu, komsuluk);
    expect(yol?.dugumler.slice(-2)).toEqual([buyume.kapiDugumu, buyume.teslimDugumu]);
    expect(yol?.dugumler[1]).toMatch(/^sira:buyume:/);
  });

  it('en kısa yol: doğrudan kenar varken uzun dolambaç seçilmez; tanımsız düğümde null', () => {
    const kucuk: NavGraph = {
      dugumler: [
        { id: 'a', tur: 'koridor', x: 0, z: 0, kanatId: null },
        { id: 'b', tur: 'koridor', x: 1, z: 0, kanatId: null },
        { id: 'c', tur: 'koridor', x: 0, z: 5, kanatId: null },
        { id: 'd', tur: 'koridor', x: 9, z: 9, kanatId: null },
      ],
      kenarlar: [{ a: 'a', b: 'b', uzunluk: 1 }, { a: 'a', b: 'c', uzunluk: 5 }, { a: 'c', b: 'b', uzunluk: 5.1 }],
    };
    expect(yolBul(kucuk, 'a', 'b')?.dugumler).toEqual(['a', 'b']);
    expect(yolBul(kucuk, 'c', 'b')?.uzunluk).toBe(5.1);
    expect(yolBul(kucuk, 'a', 'd')).toBeNull();
    expect(yolBul(kucuk, 'a', 'yok')).toBeNull();
    expect(yolBul(kucuk, 'a', 'a')?.dugumler).toEqual(['a']);
  });
});

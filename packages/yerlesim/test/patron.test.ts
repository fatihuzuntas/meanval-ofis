// Patron odası (22 Kas 2026): GM odasından ayrı, iki kat geniş; kuzeybatı köşede, kuzey dış duvara bitişik.
import { describe, expect, it } from 'vitest';
import {
  GM_ID, PATRON_KANAT, PATRON_ODA_ID, TOPLANTI_ODA_ID, komsulukKur, layout, odaGenisligi, onerilenOfis, patronKoltugu,
  yolBul,
} from '../src/index.js';
import type { Dikdortgen, LayoutGirdisi, Oda, Yerlesim } from '../src/index.js';

const kur = (g: LayoutGirdisi = onerilenOfis(), kayitModu = false): Yerlesim =>
  layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });

function oda(y: Yerlesim, kosul: (o: Oda) => boolean): Oda {
  const o = y.odalar.find(kosul);
  if (!o) throw new Error('oda yok');
  return o;
}

const kesisim = (a: Dikdortgen, b: Dikdortgen) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));

describe('patron odası', () => {
  it('kuzeybatıda, kuzey dış duvara bitişik, GM odasından ayrı ve en az iki katı geniş', () => {
    for (const kayit of [false, true]) {
      const y = kur(onerilenOfis(), kayit);
      const p = oda(y, (o) => o.patron);
      const gm = oda(y, (o) => o.gm);
      expect(p).toMatchObject({ id: PATRON_ODA_ID, ad: 'Patron Odası', kurumId: null, patron: true, gm: false, taraf: 'kuzey', oturanlar: [] });
      expect(y.odalar.filter((o) => o.patron)).toHaveLength(1);
      expect(p.sinir.z0).toBe(y.sinirlar.ana.z0);
      expect(p.sinir.x0).toBe(Math.min(...y.odalar.map((o) => o.sinir.x0)));
      expect(p.id).not.toBe(gm.id);
      expect(kesisim(p.sinir, gm.sinir)).toBe(0);
      expect(p.sinir.x1 - p.sinir.x0).toBeGreaterThanOrEqual(2 * (gm.sinir.x1 - gm.sinir.x0) - 1e-6);
      // GM patronun hemen doğusunda, kuzey cephede.
      expect(gm).toMatchObject({ taraf: 'kuzey' });
      expect(gm.sinir.x0).toBeCloseTo(p.sinir.x1, 6);
      expect(gm.sinir.z0).toBe(p.sinir.z0);
    }
  });

  it('kayıt modunda süit aynı ayak izinde: Kişisel odaların yerine oturansız nötr Toplantı Odası; Kişisel kanat çıkar', () => {
    const normal = kur();
    const y = kur(onerilenOfis(), true);
    expect(oda(y, (o) => o.patron).sinir).toEqual(oda(normal, (o) => o.patron).sinir);
    expect(y.odalar.filter((o) => o.kurumId === 'kisisel')).toHaveLength(0);
    expect(y.kanatlar.filter((k) => k.kurumId === 'kisisel')).toHaveLength(0);
    expect(y.navGraph.dugumler.filter((d) => d.kanatId === 'kisisel')).toHaveLength(0);
    const t = oda(y, (o) => o.id === TOPLANTI_ODA_ID);
    expect(t).toMatchObject({ ad: 'Toplantı Odası', kurumId: null, sentetik: true, taraf: 'guney', oturanlar: [], kanatId: PATRON_KANAT });
    const kisisel = normal.odalar.filter((o) => o.kurumId === 'kisisel');
    expect(t.sinir).toEqual({
      x0: Math.min(...kisisel.map((o) => o.sinir.x0)), z0: kisisel[0]?.sinir.z0, x1: Math.max(...kisisel.map((o) => o.sinir.x1)), z1: kisisel[0]?.sinir.z1,
    });
    expect(normal.odalar.some((o) => o.id === TOPLANTI_ODA_ID)).toBe(false);
  });

  it('tohumda kayıt modu açık/kapalı: GM odası ve tüm kurum/çekirdek odaları birebir aynı sınırda', () => {
    const normal = kur();
    const y = kur(onerilenOfis(), true);
    const sinirlar = (z: Yerlesim) => new Map(z.odalar.filter((o) => o.kurumId !== 'kisisel' && o.id !== TOPLANTI_ODA_ID).map((o) => [o.id, o.sinir]));
    expect(sinirlar(y)).toEqual(sinirlar(normal));
    expect(oda(y, (o) => o.gm).sinir).toEqual(oda(normal, (o) => o.gm).sinir);
    expect(y.sinirlar).toEqual(normal.sinirlar);
    expect(y.yanBina).toEqual(normal.yanBina);
  });

  it('ikiden çok kişisel oda süiti doğuya genişletir: ayak izi güney odalarının toplamı, patron aynı genişlikte', () => {
    const g = onerilenOfis();
    const ek = { ...g, odalar: [...g.odalar, { id: 'saglik', ad: 'Sağlık', kurum: 'kisisel' }], calisanlar: [...g.calisanlar, { id: 'saglik-asistani', oda: 'saglik' }] };
    const y = kur(ek);
    const p = oda(y, (o) => o.patron);
    const kisisel = y.odalar.filter((o) => o.kurumId === 'kisisel');
    expect(kisisel.map((o) => o.id)).toEqual(['kariyer', 'planlama', 'saglik']);
    expect(Math.min(...kisisel.map((o) => o.sinir.x0))).toBeCloseTo(p.sinir.x0, 6);
    expect(Math.max(...kisisel.map((o) => o.sinir.x1))).toBeCloseTo(p.sinir.x1, 6);
    expect(p.sinir.x1 - p.sinir.x0).toBeGreaterThanOrEqual(3 * 4.8 - 1e-6);
    // Kayıt modunda aynı ayak izi: GM aynı yerde.
    const k = kur(ek, true);
    expect(oda(k, (o) => o.gm).sinir).toEqual(oda(y, (o) => o.gm).sinir);
    expect(oda(k, (o) => o.id === TOPLANTI_ODA_ID).sinir.x1).toBeCloseTo(p.sinir.x1, 6);
  });

  it('patron koltuğu ana masada, kuzey duvarın ortasında, yüzü güneye; navGraph düğümü ve yer değil', () => {
    const y = kur();
    const p = oda(y, (o) => o.patron);
    const k = patronKoltugu(p);
    if (!k) throw new Error('patron koltuğu yok');
    expect(k.x).toBeCloseTo((p.sinir.x0 + p.sinir.x1) / 2, 2);
    expect(k.x).toBeCloseTo((p.masa.x0 + p.masa.x1) / 2, 2);
    expect(k.z).toBeGreaterThan(p.sinir.z0);
    expect(k.z).toBeLessThan(p.masa.z0);
    expect(k.yon).toBe(0);
    expect(y.navGraph.dugumler.some((d) => d.tur === 'yer' && Math.hypot(d.x - k.x, d.z - k.z) < 0.01)).toBe(false);
    expect(y.yerler.filter((r) => r.bolge === p.id)).toHaveLength(0);
    expect(patronKoltugu(oda(y, (o) => o.gm))).toBeNull();
  });

  it('Kişisel asistan odaları patron odasının karşı cephesinde ve bitişiğinde, aynı satırda', () => {
    const y = kur();
    const p = oda(y, (o) => o.patron);
    const kisisel = y.odalar.filter((o) => o.kurumId === 'kisisel');
    expect(kisisel.map((o) => o.id)).toEqual(['kariyer', 'planlama']);
    for (const o of kisisel) {
      expect(o.kanatId).toBe(p.kanatId);
      expect(o.taraf).toBe('guney');
      expect(o.sinir.x0).toBeGreaterThanOrEqual(p.sinir.x0 - 1e-6);
      expect(o.sinir.x1).toBeLessThanOrEqual(p.sinir.x1 + 1e-6);
    }
    expect(y.yerler.filter((r) => r.bolge === 'kariyer').map((r) => r.sahip)).toEqual(['is-bulma', 'cv-duzenleme']);
    expect(y.yerler.filter((r) => r.bolge === 'planlama').map((r) => r.sahip)).toEqual(['kisisel-asistan', 'hayat-planlama']);
  });

  it('GM odası eski hâlinde: yalnız GM, koltuk odadaki normal ilk yuvada, genişlik formülde', () => {
    const y = kur();
    const gm = oda(y, (o) => o.gm);
    const koltuklar = y.yerler.filter((r) => r.bolge === gm.id);
    expect(koltuklar.map((r) => r.sahip)).toEqual([GM_ID]);
    expect(gm.sinir.x1 - gm.sinir.x0).toBeCloseTo(odaGenisligi(1));
    expect(koltuklar[0]?.x).toBeCloseTo((gm.masa.x0 + gm.masa.x1) / 2, 2);
    expect(koltuklar[0]?.z).toBeLessThan(gm.masa.z0);
  });

  it('GM koltuğundan patron kapısına ve her teslim noktasına yol var', () => {
    const y = kur();
    const gm = y.yerler.find((r) => r.sahip === GM_ID);
    if (!gm) throw new Error('GM yok');
    const k = komsulukKur(y.navGraph);
    const p = oda(y, (o) => o.patron);
    expect(yolBul(y.navGraph, gm.dugum, p.kapiDugumu, k)).not.toBeNull();
    for (const o of y.odalar) expect(yolBul(y.navGraph, gm.dugum, o.teslimDugumu, k), o.id).not.toBeNull();
  });

  it('YAML\'da "patron" kimlikli oda sıradan çekirdek odası; üretilen patron odası ayrı kimlikte; deterministik', () => {
    const g = onerilenOfis();
    const z = { ...g, odalar: [...g.odalar, { id: 'patron', ad: 'Sahte' }], calisanlar: [...g.calisanlar, { id: 'x', oda: 'patron' }] };
    const y = kur(z);
    expect(y.odalar.filter((o) => o.id === PATRON_ODA_ID)).toHaveLength(1);
    expect(y.odalar.find((o) => o.id === 'patron')).toMatchObject({ patron: false, kurumId: null, oturanlar: ['x'] });
    expect(y.uyarilar.some((u) => u.includes('"patron"'))).toBe(false);
    expect(kur(z)).toEqual(y);
  });

  it('boş girdide de patron süiti kendi kanadında (patron + Toplantı Odası)', () => {
    const y = layout([], [], [], []);
    expect(y.kanatlar.map((k) => k.id)).toEqual([PATRON_KANAT]);
    expect(y.odalar.map((o) => o.id)).toEqual([PATRON_ODA_ID, TOPLANTI_ODA_ID]);
  });

  it('üretilen kimlikte (YAML deseni dışı) ham girdi odası yok sayılır; YAML "toplanti" odası kalır', () => {
    const g = onerilenOfis();
    const odalar = [...g.odalar, { id: TOPLANTI_ODA_ID, ad: 'Sahte' }, { id: 'toplanti', ad: 'Toplantı' }];
    const y = kur({ ...g, odalar, calisanlar: [...g.calisanlar, { id: 't', oda: 'toplanti' }] }, true);
    expect(y.odalar.filter((o) => o.id === TOPLANTI_ODA_ID)).toHaveLength(1);
    expect(y.odalar.find((o) => o.id === 'toplanti')?.oturanlar).toEqual(['t']);
    expect(y.uyarilar).toContain(`Yinelenen oda kimliği "${TOPLANTI_ODA_ID}" yok sayıldı`);
  });
});

// Prestij kuralı (22 Kas 2026): yalnız prestijli kurumlar + Kişisel kanat alır; diğerlerinin aktif projeleri
// son kanattaki ortak proje odalarına gider. Hiçbir kurum prestijli değilse eski düzen.
import { describe, expect, it } from 'vitest';
import {
  GM_ID, KURUM_ODASI_KAPASITE, PRESTIJ_ODA_GENISLIK, PROJE_KANAT, komsulukKur, layout, onerilenOfis, sentetikOdaId, yolBul,
} from '../src/index.js';
import type { Dikdortgen, LayoutGirdisi, Oda, OdaGirdisi, ProjeGirdisi, Yerlesim } from '../src/index.js';
import { onekliSenaryo } from './yardimci/senaryo.js';

const kur = (g: LayoutGirdisi, kayitModu = false): Yerlesim =>
  layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });

const PRESTIJLI = ['meanval', 'ark', 'selvi', 'atlas'];

/** Odanın satır cephesindeki (şerit) komşuları, batıdan doğuya. */
function serit(y: Yerlesim, o: Oda): Oda[] {
  const satir = y.kanatlar.find((k) => k.id === o.kanatId)?.satir;
  const ayni = new Set(y.kanatlar.filter((k) => k.satir === satir).map((k) => k.id));
  return y.odalar.filter((d) => ayni.has(d.kanatId) && d.taraf === o.taraf).sort((a, b) => a.sinir.x0 - b.sinir.x0);
}

const kesisim = (a: Dikdortgen, b: Dikdortgen) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));

/** Tohum + prestijsiz "musteri" kurumu ve onun aktif/geçici projeleri. */
function musterili(ekProje: ProjeGirdisi[] = [], ekOda: OdaGirdisi[] = []): LayoutGirdisi {
  const g = onerilenOfis();
  return {
    ...g,
    kurumlar: [...g.kurumlar, { id: 'musteri', ad: 'Müşteri', renk: '#EB5757' }],
    odalar: [...g.odalar, { id: 'musteri-oda', ad: 'Müşteri', kurum: 'musteri' }, ...ekOda],
    calisanlar: [...g.calisanlar, { id: 'musteri-rol', oda: 'musteri-oda' }],
    projeler: [
      ...g.projeler,
      { id: 'uzun-is', kurum: 'musteri', durum: 'aktif', oda: 'musteri-oda' },
      { id: 'uzun-is-2', kurum: 'musteri', durum: 'aktif' },
      { id: 'yeni-is', kurum: 'musteri', durum: 'gecici' },
      ...ekProje,
    ],
  };
}

describe('prestijli kurumlar', () => {
  const y = kur(musterili());

  it('yalnız dört prestijli kurum + Kişisel kanat alır; prestijsiz kurum kanat açmaz, Proje Odaları ortak alan bloğuna bitişik', () => {
    expect(new Set(y.kanatlar.map((k) => k.kurumId))).toEqual(new Set(['kisisel', null, ...PRESTIJLI]));
    expect(y.kanatlar.filter((k) => k.id.startsWith(PROJE_KANAT)).every((k) => Math.abs(k.sinir.x1 - y.sinirlar.yan.x0) < 1e-6)).toBe(true);
    expect(y.odalar.some((o) => o.kurumId === 'musteri')).toBe(false);
    expect(y.uyarilar).toContain('Oda "musteri-oda" prestijsiz kurumda; kanat açılmadı');
    expect(y.uyarilar.some((u) => u.includes('"uzun-is"'))).toBe(true);
  });

  it('prestijsizin aktif projesi ortak proje odasında, Yer.kurumId ve rengi projenin kurumu', () => {
    const oda = y.odalar.find((o) => o.id === 'proje-odasi-1');
    expect(oda).toMatchObject({ ad: 'Proje Odası 1', kurumId: null, ortakProje: true, sentetik: true, kanatId: PROJE_KANAT });
    expect(oda?.oturanlar).toEqual(['uzun-is', 'uzun-is-2']);
    for (const id of ['uzun-is', 'uzun-is-2']) {
      expect(y.yerler.find((r) => r.sahip === id)).toMatchObject({ bolge: 'proje-odasi-1', kurumId: 'musteri', renk: '#EB5757' });
    }
    // Geçici iş davranışı değişmez: Yeni İş podunda.
    expect(y.yanBina.podlar.find((p) => p.projeId === 'yeni-is')).toMatchObject({ kurumId: 'musteri' });
  });

  it('temsil odası: sentetik kanat:<kurum> (İş Kabul odası temsil sayılmaz), ≥ 1,35 × standart, tek; amblem yalnız girdiden (tohumda yalnız paketli meanval)', () => {
    for (const id of PRESTIJLI) {
      const k = y.kanatlar.find((d) => d.id === id);
      expect(k).toMatchObject({ prestijli: true, amblem: id === 'meanval' ? 'meanval' : null, kurumId: id });
      const temsil = y.odalar.filter((o) => o.kurumId === id && o.prestijli);
      expect(temsil.map((o) => o.id)).toEqual([sentetikOdaId(id)]);
      expect(temsil[0]).toMatchObject({ kanatId: id, sentetik: true });
      expect((temsil[0]?.sinir.x1 ?? 0) - (temsil[0]?.sinir.x0 ?? 0)).toBeGreaterThanOrEqual(Math.max(PRESTIJ_ODA_GENISLIK, 1.35 * 4.8));
      for (const d of y.kanatlar.filter((r) => r.kurumId === id)) expect(d).toMatchObject({ prestijli: true, amblem: id === 'meanval' ? 'meanval' : null });
    }
    expect(y.odalar.find((o) => o.id === 'yonetim-finans')).toMatchObject({ prestijli: false, kanatId: 'meanval:2' });
    expect(y.odalar.find((o) => o.id === sentetikOdaId('meanval'))?.oturanlar).toEqual([]);
    expect(y.odalar.find((o) => o.id === sentetikOdaId('selvi'))?.oturanlar).toEqual(['Selvi']);
    for (const k of y.kanatlar.filter((d) => d.kurumId === null || !PRESTIJLI.includes(d.kurumId))) {
      expect(k).toMatchObject({ prestijli: false, amblem: null });
    }
    const amblemsiz = onerilenOfis();
    const z = kur({ ...amblemsiz, kurumlar: amblemsiz.kurumlar.map((k) => ({ id: k.id, ad: k.ad, prestijli: k.prestijli })) });
    expect(z.kanatlar.every((k) => k.amblem === null)).toBe(true);
  });

  it('kayıt modunda Kanat.amblem her zaman null (girdi amblem taşısa da)', () => {
    const z = kur(musterili(), true);
    expect(z.kanatlar.filter((k) => k.prestijli).length).toBeGreaterThan(0);
    expect(z.kanatlar.every((k) => k.amblem === null)).toBe(true);
  });

  it('Prestij Galerisi: dört temsil odası satır 1\'in batı başında yan yana; kurumların diğer odaları sonra', () => {
    for (const z of [kur(onerilenOfis()), kur(onerilenOfis(), true), y]) {
      const temsil = z.odalar.filter((o) => o.prestijli);
      expect(temsil.map((o) => o.kurumId)).toEqual(PRESTIJLI);
      for (const o of temsil) {
        expect(z.kanatlar.find((k) => k.id === o.kanatId)?.satir).toBe(1);
        // Şeridin başı yalnız temsil odaları (araya başka oda girmez), batı omurgasından başlar.
        const l = serit(z, o);
        const bas = l.findIndex((d) => !d.prestijli);
        expect(bas === -1 || l.indexOf(o) < bas, o.id).toBe(true);
        expect(l[0]?.sinir.x0).toBeCloseTo(Math.min(...z.odalar.map((d) => d.sinir.x0)), 6);
      }
      // Kurumların diğer odaları galeriden sonra: satır ≥ 1 ve satır 1'de temsil odalarının doğusunda.
      for (const o of z.odalar.filter((d) => d.kurumId !== null && PRESTIJLI.includes(d.kurumId) && !d.prestijli)) {
        const satir = z.kanatlar.find((k) => k.id === o.kanatId)?.satir ?? 0;
        expect(satir, o.id).toBeGreaterThanOrEqual(1);
        if (satir === 1) for (const t of serit(z, o).filter((d) => d.prestijli)) expect(t.sinir.x1).toBeLessThanOrEqual(o.sinir.x0 + 1e-6);
      }
    }
  });

  it('YAML\'da açıkça işaretli temsil odası sentetik odanın yerine geçer', () => {
    const g = onerilenOfis();
    const z = kur({ ...g, odalar: g.odalar.map((o) => (o.id === 'ark-ofis' ? { ...o, temsil: true } : o)) });
    expect(z.odalar.find((o) => o.id === 'ark-ofis')).toMatchObject({ prestijli: true, kanatId: 'ark', oturanlar: ['ark-sso', 'ark-web'] });
    expect(z.odalar.some((o) => o.id === sentetikOdaId('ark'))).toBe(false);
    expect(z.odalar.filter((o) => o.prestijli).map((o) => o.kurumId)).toEqual(PRESTIJLI);
  });

  it('Proje Odaları satır sonunda, ortak alan bloğuna bitişik', () => {
    const z = kur(musterili(Array.from({ length: 7 }, (_, i): ProjeGirdisi => ({ id: `m-${i}`, kurum: 'musteri', durum: 'aktif' }))));
    for (const zz of [y, z]) {
      const proje = zz.odalar.filter((o) => o.ortakProje);
      expect(proje.length).toBeGreaterThan(0);
      for (const o of proje) {
        const l = serit(zz, o);
        expect(l.slice(l.indexOf(o)).every((d) => d.ortakProje), o.id).toBe(true);
        expect(l.at(-1)?.sinir.x1).toBeCloseTo(zz.sinirlar.yan.x0, 6);
      }
    }
  });

  it('YAML ortak-proje odası: açık seçim korunur, diğerleri en az dolu odaya; sentetik açılmaz', () => {
    const ortak: OdaGirdisi[] = [{ id: 'ortak-a', ad: 'Ortak A', tur: 'ortak-proje' }, { id: 'ortak-b', ad: 'Ortak B', tur: 'ortak-proje' }];
    const ek: ProjeGirdisi[] = [{ id: 'secili', kurum: 'musteri', durum: 'aktif', oda: 'ortak-b' }];
    const z = kur(musterili(ek, ortak));
    expect(z.odalar.filter((o) => o.ortakProje).map((o) => `${o.id}:${o.oturanlar.join('+')}`))
      .toEqual(['ortak-a:uzun-is', 'ortak-b:uzun-is-2+secili']);
    expect(z.odalar.some((o) => o.id.startsWith('proje-odasi'))).toBe(false);
    // Prestijli kurum da ortak odayı açıkça seçebilir.
    const p = kur(musterili([{ id: 'mv-ortak', kurum: 'meanval', durum: 'aktif', oda: 'ortak-a' }], ortak));
    expect(p.yerler.find((r) => r.sahip === 'mv-ortak')).toMatchObject({ bolge: 'ortak-a', kurumId: 'meanval' });
  });

  it('sentetik proje odaları dörtlü dolar: 9 proje → 3 oda', () => {
    const ek = Array.from({ length: 7 }, (_, i): ProjeGirdisi => ({ id: `m-${i}`, kurum: 'musteri', durum: 'aktif' }));
    const z = kur(musterili(ek));
    expect(z.odalar.filter((o) => o.ortakProje).map((o) => o.oturanlar.length)).toEqual([4, 4, 1]);
    expect(z.odalar.filter((o) => o.ortakProje).map((o) => o.ad)).toEqual(['Proje Odası 1', 'Proje Odası 2', 'Proje Odası 3']);
  });

  it('kisisel prestijli işaretlense de prestijli sayılmaz; tek başına prestij düzenini açmaz', () => {
    const g = onerilenOfis();
    const kurumlar = g.kurumlar.map((k) => ({ ...k, prestijli: k.id === 'kisisel' }));
    const z = kur({ ...g, kurumlar });
    expect(z.kanatlar.find((k) => k.id === 'kisisel')?.prestijli).toBe(false);
    expect(z.odalar.some((o) => o.prestijli || o.ortakProje)).toBe(false);
  });
});

describe('hiçbir kurum prestijli değilse eski düzen', () => {
  it('her kurum kendi kanadını alır; Proje Odaları ve galeri yok; prestij bayrakları kapalı', () => {
    const g = musterili();
    const y = kur({ ...g, kurumlar: g.kurumlar.map((k) => ({ id: k.id, ad: k.ad, renk: k.renk })) });
    expect([...new Set(y.kanatlar.map((k) => k.id.split(':')[0]))]).toEqual(['kisisel', 'cekirdek', 'meanval', 'ark', 'selvi', 'atlas', 'musteri']);
    expect(y.yerler.find((r) => r.sahip === 'uzun-is')).toMatchObject({ bolge: 'musteri-oda', kurumId: 'musteri' });
    expect(y.odalar.some((o) => o.prestijli || o.ortakProje)).toBe(false);
    expect(y.kanatlar.some((k) => k.prestijli)).toBe(false);
  });
});

describe('büyüme taraması (prestij düzeni)', () => {
  it('0/10/40/100 projede oda/yer çakışması yok, W/D makul, GM her yere ulaşır, deterministik', () => {
    for (const n of [0, 10, 40, 100]) {
      const g = onekliSenaryo(n);
      const y = kur(g);
      expect(kur(g), `n=${n}`).toEqual(y);
      const { ana, yan } = y.sinirlar;
      const oran = (ana.x1 - ana.x0) / (ana.z1 - ana.z0);
      expect(oran, `n=${n}`).toBeGreaterThanOrEqual(0.6);
      expect(oran, `n=${n}`).toBeLessThanOrEqual(1.6);
      y.odalar.forEach((o, i) => {
        expect(o.sinir.x0 >= ana.x0 && o.sinir.x1 <= ana.x1 && o.sinir.z0 >= ana.z0 && o.sinir.z1 <= ana.z1, o.id).toBe(true);
        expect(kesisim(o.sinir, yan), `${o.id} ∩ ortak`).toBeLessThan(1e-6);
        for (const p of y.odalar.slice(i + 1)) expect(kesisim(o.sinir, p.sinir), `${o.id} ∩ ${p.id}`).toBeLessThan(1e-6);
      });
      const oturma = y.yerler.filter((r) => r.tur === 'koltuk' || r.tur === 'pod-koltuk' || r.tur === 'kanepe');
      oturma.forEach((a, i) => {
        for (const b of oturma.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} ~ ${b.id}`).toBeGreaterThan(0.5);
      });
      expect(new Set(y.yerler.map((r) => r.id)).size).toBe(y.yerler.length);
      // Örtük yerleşimde kurum odası KURUM_ODASI_KAPASITE'yi aşmaz (fazlası "Ekip N" odasına).
      for (const o of y.odalar.filter((d) => d.kurumId !== null && d.kurumId !== 'kisisel')) {
        expect(o.oturanlar.filter((id) => id.startsWith('a-')).length, `n=${n} ${o.id}`).toBeLessThanOrEqual(KURUM_ODASI_KAPASITE);
      }
      expect(y.odalar.some((o) => o.id.includes(':ekip:'))).toBe(n >= 40);
      expect(y.odalar.filter((o) => o.patron)).toHaveLength(1);
      expect(y.kanatlar.some((k) => k.id === 'k4')).toBe(false);
      const gm = y.yerler.find((r) => r.sahip === GM_ID);
      if (!gm) throw new Error('GM yok');
      const k = komsulukKur(y.navGraph);
      const hedefler = [...y.odalar.map((o) => o.teslimDugumu), ...y.yanBina.hazirPodlar.map((p) => p.yerId)];
      for (const h of hedefler) expect(yolBul(y.navGraph, gm.dugum, h, k), `n=${n} ${h}`).not.toBeNull();
    }
  });
});

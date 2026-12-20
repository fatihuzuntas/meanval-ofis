// Kat planı (kare düzen, 22 Kas 2026): iki yana yaslı satırlar, derinlik dengesi, ölçütler ve büyüme taramaları.
import { describe, expect, it } from 'vitest';
import { coz } from '../src/cozum.js';
import { bolgeOlcusu } from '../src/yanBina.js';
import {
  EN_BOY_ALT, EN_BOY_UST, GENISLETME_UST, PATRON_ODA_GENISLIK, PRESTIJ_ODA_GENISLIK, birlesimAlani, bosZeminOrani,
  doguBosHaliOrani, envanterdenUzakProjeler, katOlcusu, katPlaniSec, layout, odaGenisligi, onerilenOfis, PATRON_ODA_ID,
  TOPLANTI_ODA_ID,
} from '../src/index.js';
import type { Birim, Dikdortgen, LayoutGirdisi, Oda, OdaGirdisi, CalisanGirdisi, ProjeGirdisi, Yerlesim } from '../src/index.js';
import { onekliSenaryo } from './yardimci/senaryo.js';
import { sahteEnvanter } from './yardimci/envanter.js';

const kesisim = (a: Dikdortgen, b: Dikdortgen) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));
const kur = (g: LayoutGirdisi, kayitModu = false): Yerlesim =>
  layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });
const oran = (y: Yerlesim) => (y.sinirlar.ana.x1 - y.sinirlar.ana.x0) / (y.sinirlar.ana.z1 - y.sinirlar.ana.z0);

/** Beş prestijsiz kurum, kurum başına iki oda; n aktif proje odalara dağılır; geçici/salon/arşiv/uzak n ile ölçeklenir. */
function buyume(n: number): LayoutGirdisi {
  const kurumlar = Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, ad: `Kurum ${i}` }));
  const odalar: OdaGirdisi[] = [
    { id: 'yonetim', ad: 'GM' }, { id: 'beyin', ad: 'Beyin' }, { id: 'kreatif', ad: 'Kreatif' },
    ...kurumlar.flatMap((k) => [{ id: `${k.id}-a`, ad: 'A', kurum: k.id }, { id: `${k.id}-b`, ad: 'B', kurum: k.id }]),
  ];
  const calisanlar: CalisanGirdisi[] = [
    { id: 'gm', oda: 'yonetim', tur: 'yonetim' },
    ...Array.from({ length: 4 }, (_, i) => ({ id: `beyin-${i}`, oda: 'beyin' })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: `kreatif-${i}`, oda: 'kreatif' })),
    ...kurumlar.map((k) => ({ id: `rol-${k.id}`, oda: `${k.id}-a` })),
  ];
  const projeler: ProjeGirdisi[] = [];
  const ekle = (onek: string, adet: number, durum: ProjeGirdisi['durum'], uzak = false) => {
    for (let i = 0; i < adet; i++) {
      const kurum = `k${i % 5}`;
      projeler.push({ id: `${onek}-${i}`, kurum, durum, uzak, oda: durum === 'aktif' ? `${kurum}-${i % 2 === 0 ? 'a' : 'b'}` : undefined });
    }
  };
  ekle('aktif', n, 'aktif');
  ekle('gecici', Math.ceil(n / 10), 'gecici');
  ekle('salon', Math.ceil(n / 4), 'beklemede');
  ekle('arsiv', n * 2, 'arsiv', true);
  ekle('kart', Math.ceil(n / 2), 'aktif', true);
  return { kurumlar, odalar, calisanlar, projeler };
}

function tohumEnvanterli(): LayoutGirdisi {
  const g = onerilenOfis();
  return { ...g, projeler: [...g.projeler, ...envanterdenUzakProjeler(sahteEnvanter())] };
}

function cakismasiz(y: Yerlesim): void {
  const { ana, yan } = y.sinirlar;
  const icinde = (d: Dikdortgen) => d.x0 >= ana.x0 - 1e-6 && d.x1 <= ana.x1 + 1e-6 && d.z0 >= ana.z0 - 1e-6 && d.z1 <= ana.z1 + 1e-6;
  y.odalar.forEach((o, i) => {
    expect(icinde(o.sinir), o.id).toBe(true);
    expect(kesisim(o.sinir, yan), `${o.id} ∩ ortak`).toBeLessThan(1e-6);
    for (const p of y.odalar.slice(i + 1)) expect(kesisim(o.sinir, p.sinir), `${o.id} ∩ ${p.id}`).toBeLessThan(1e-6);
  });
  y.kanatlar.forEach((k, i) => {
    for (const l of y.kanatlar.slice(i + 1)) expect(kesisim(k.sinir, l.sinir), `${k.id} ∩ ${l.id}`).toBeLessThan(1e-6);
  });
  for (const b of y.yanBina.bolgeler) expect(icinde(b.sinir), b.id).toBe(true);
  for (const d of [...y.yanBina.podlar, ...y.yanBina.rafUniteleri, ...y.yanBina.kartliklar, ...y.yanBina.kanepeGruplari]) {
    expect(d.sinir.x0 >= yan.x0 && d.sinir.x1 <= yan.x1 + 1e-6, d.id).toBe(true);
  }
}

/** Satır cephesi (şerit) başına odalar, batıdan doğuya. */
function seritler(y: Yerlesim): Map<string, Oda[]> {
  const m = new Map<string, Oda[]>();
  for (const k of y.kanatlar) {
    for (const id of k.odaIdleri) {
      const o = y.odalar.find((d) => d.id === id);
      if (!o) throw new Error(id);
      const a = `${k.satir}:${o.taraf}`;
      m.set(a, [...(m.get(a) ?? []), o]);
    }
  }
  for (const l of m.values()) l.sort((a, b) => a.sinir.x0 - b.sinir.x0);
  return m;
}

const dogal = (o: Oda) => Math.max(odaGenisligi(o.oturanlar.length), o.prestijli ? PRESTIJ_ODA_GENISLIK : 0);
const genislik = (o: Oda) => o.sinir.x1 - o.sinir.x0;

/** İki yana yaslı: her şerit ilk odanın batısından (omurga) ortak alana boşluksuz dolar; genişleme kuralları. */
function yasliMi(y: Yerlesim): void {
  const bati = Math.min(...y.odalar.map((o) => o.sinir.x0));
  for (const [anahtar, l] of seritler(y)) {
    expect(l[0]?.sinir.x0, anahtar).toBeCloseTo(bati, 6);
    for (let i = 1; i < l.length; i++) expect(l[i]?.sinir.x0, anahtar).toBeCloseTo(l[i - 1]?.sinir.x1 ?? 0, 6);
    expect(l.at(-1)?.sinir.x1, anahtar).toBeCloseTo(y.sinirlar.yan.x0, 6);
    // Süit dışındaki odalar: doğal ≤ genişlik ≤ 1,6 × doğal; GM genişlemez. Patron/temsil önce genişler.
    const serbest = l.filter((o) => !o.patron && !(o.kurumId === 'kisisel' || o.id === TOPLANTI_ODA_ID));
    for (const o of serbest) {
      expect(genislik(o), o.id).toBeGreaterThanOrEqual(dogal(o) - 1e-6);
      expect(genislik(o), o.id).toBeLessThanOrEqual(GENISLETME_UST * dogal(o) + 0.02);
      if (o.gm) expect(genislik(o), o.id).toBeCloseTo(dogal(o), 6);
    }
    if (serbest.some((o) => !o.prestijli && genislik(o) > dogal(o) + 0.02)) {
      for (const o of serbest.filter((d) => d.prestijli)) expect(genislik(o), o.id).toBeGreaterThan(GENISLETME_UST * dogal(o) - 0.02);
    }
  }
}

describe('kat planı — iki yana yaslı satırlar', () => {
  const tohum = kur(onerilenOfis());

  it('tohum: deterministik; satır 0 patron süiti + GM + çekirdek; galeri satır 1; çakışma yok', () => {
    expect(kur(onerilenOfis())).toEqual(tohum);
    expect(tohum.kanatlar[0]).toMatchObject({ id: 'kisisel', satir: 0, taraf: null, odaIdleri: [PATRON_ODA_ID, 'kariyer', 'planlama'] });
    expect(tohum.kanatlar[1]).toMatchObject({ id: 'cekirdek', satir: 0, taraf: 'kuzey' });
    expect(tohum.kanatlar[1]?.odaIdleri[0]).toBe('yonetim');
    expect(tohum.kanatlar.filter((k) => k.satir === 1).map((k) => k.id)).toEqual(['meanval', 'ark', 'selvi', 'atlas']);
    // İkinci ve sonraki diziler `<sahip>:n` kimliği alır; sahip kimliği tek.
    expect(new Set(tohum.kanatlar.map((k) => k.id)).size).toBe(tohum.kanatlar.length);
    expect(tohum.kanatlar.map((k) => k.id)).toContain('meanval:2');
    cakismasiz(tohum);
  });

  it('her şerit batı omurgasından ortak alana boşluksuz dolar; genişleme ≤ 1,6×, GM sabit, önce patron/temsil', () => {
    yasliMi(tohum);
    yasliMi(kur(onerilenOfis(), true));
    yasliMi(kur(tohumEnvanterli()));
    for (const n of [0, 40, 100]) yasliMi(kur(onekliSenaryo(n)));
    // Tohumda galeri şeritleri yalnız temsil odaları: dört oda ≥ 1,35 × standart, artık önce onlara.
    for (const o of tohum.odalar.filter((d) => d.prestijli)) expect(genislik(o)).toBeGreaterThan(1.35 * 4.8 * 1.5);
  });

  it('derinlik dengesi: ortak alan satırlara sığar (fazlası salon dekoru), k ∈ 1..3, W/D ∈ [0,85; 1,18]', () => {
    for (const [ad, y, g] of [
      ['tohum', tohum, onerilenOfis()], ['kayıt', kur(onerilenOfis(), true), onerilenOfis()],
      ['envanter', kur(tohumEnvanterli()), tohumEnvanterli()],
    ] as const) {
      const { ana, yan } = y.sinirlar;
      const satirSayisi = Math.max(...y.kanatlar.map((k) => k.satir)) + 1;
      expect(ana.z1 - ana.z0, ad).toBeCloseTo(satirSayisi * 13.2, 6);
      expect(yan, ad).toMatchObject({ z0: ana.z0, z1: ana.z1, x1: ana.x1 });
      const k = Math.round((yan.x1 - yan.x0 - 2.4) / 4.2);
      expect(k, ad).toBeGreaterThanOrEqual(1);
      expect(k, ad).toBeLessThanOrEqual(3);
      expect(bolgeOlcusu(coz(g.kurumlar, g.odalar, g.calisanlar, g.projeler), k).toplam, ad).toBeLessThanOrEqual(ana.z1 - ana.z0 + 1e-6);
      expect(oran(y), ad).toBeGreaterThanOrEqual(EN_BOY_ALT);
      expect(oran(y), ad).toBeLessThanOrEqual(EN_BOY_UST);
      // Salonun derinlik fazlası dekorla dolar: salon tabanında ≤ 3,6 m (bir hücre) boşluk.
      const salon = y.yanBina.bolgeler.find((b) => b.id === 'salon');
      const enAlt = Math.max(...[...y.yanBina.dekorlar, ...y.yanBina.kanepeGruplari, ...y.yanBina.kartliklar].map((d) => d.sinir.z1));
      expect((salon?.sinir.z1 ?? 0) - enAlt, ad).toBeLessThanOrEqual(3.6);
    }
  });

  it('plan seçimi: ortak alan satırlara sığan k içinde derinlik farkı en küçük olan; deterministik', () => {
    const g = onerilenOfis();
    const olcu = katOlcusu(coz(g.kurumlar, g.odalar, g.calisanlar, g.projeler));
    const sec = (d: readonly number[]) => katPlaniSec(olcu, (k) => d[k - 1] ?? 99);
    // Üç satırda (39,6 m): k=1 sığmaz (45), k=2 farkı 8,6, k=3 farkı 15,6 → k=2.
    expect(sec([45, 31, 24])).toMatchObject({ satirSayisi: 3, bolgeSutun: 2, kati: true });
    // k=3 farkı 0,6 → k=3.
    expect(sec([32, 31, 39])).toMatchObject({ satirSayisi: 3, bolgeSutun: 3, kati: true });
    expect(sec([45, 31, 24])).toEqual(sec([45, 31, 24]));
    // Her şerit tam dolu, satır uzunluğu kadar.
    const plan = sec([45, 31, 24]);
    for (const s of plan.seritler) {
      expect(s.bos).toBeLessThan(1e-6);
      expect(s.bas + s.birimler.reduce((t, u) => t + u.genislik, 0)).toBeCloseTo(plan.satirUzunlugu, 6);
    }
  });

  it('ölçüt: boş zemin ≤ 0,10 ve ortak alanda boş halı ≤ 0,15 (tohum, kayıt, envanter, 0/10/40/100 taramaları)', () => {
    const adaylar: Array<[string, Yerlesim]> = [
      ['tohum', tohum], ['kayıt', kur(onerilenOfis(), true)], ['envanter', kur(tohumEnvanterli())],
      ...[0, 10, 40, 100].flatMap((n): Array<[string, Yerlesim]> => [
        [`prestij n=${n}`, kur(onekliSenaryo(n))], [`prestij+kayıt n=${n}`, kur(onekliSenaryo(n), true)],
        [`eski düzen n=${n}`, kur(buyume(n))],
      ]),
    ];
    for (const [ad, y] of adaylar) {
      expect(bosZeminOrani(y), ad).toBeLessThanOrEqual(0.1);
      expect(doguBosHaliOrani(y), ad).toBeLessThanOrEqual(0.15);
      cakismasiz(y);
    }
    // Katı planlı tohumda ana alanda hiç boş parke yok.
    expect(bosZeminOrani(tohum)).toBeLessThan(1e-6);
  });

  it('birlesimAlani: çakışan dikdörtgenler bir kez sayılır, sınıra kırpılır', () => {
    const s = { x0: 0, z0: 0, x1: 10, z1: 10 };
    expect(birlesimAlani([{ x0: 0, z0: 0, x1: 4, z1: 4 }, { x0: 2, z0: 2, x1: 6, z1: 6 }], s)).toBeCloseTo(28);
    expect(birlesimAlani([{ x0: -5, z0: -5, x1: 5, z1: 5 }], s)).toBeCloseTo(25);
    expect(birlesimAlani([], s)).toBe(0);
  });

  it('eski düzen (prestijsiz) büyüme taraması: W/D ∈ [0,75; 1,3], çakışma yok, deterministik', () => {
    for (const n of [0, 10, 40, 100]) {
      const y = kur(buyume(n));
      expect(oran(y), `n=${n}`).toBeGreaterThanOrEqual(0.75);
      expect(oran(y), `n=${n}`).toBeLessThanOrEqual(1.3);
      expect(kur(buyume(n))).toEqual(y);
    }
  });

  it('ortak alan satırlara sığmazsa blok genişler ya da satır eklenir; bina kareye yakın kalır', () => {
    const g = onerilenOfis();
    const temel = kur(g);
    for (let i = 0; i < 60; i++) g.projeler.push({ id: `gecici-${i}`, durum: 'gecici', kurum: 'meanval' });
    const y = kur(g);
    expect(y.sinirlar.yan.x1 - y.sinirlar.yan.x0).toBeGreaterThanOrEqual(temel.sinirlar.yan.x1 - temel.sinirlar.yan.x0);
    expect(y.yanBina.hazirPodlar).toHaveLength(3);
    expect(oran(y)).toBeGreaterThanOrEqual(0.6);
    expect(oran(y)).toBeLessThanOrEqual(1.6);
    cakismasiz(y);
  });

  it('çok odada plan seçimi hızlı kalır', () => {
    const b = (d: number): Birim => ({ dogal: d, ust: GENISLETME_UST * d, oncelik: false });
    const olcu = {
      suit: PATRON_ODA_GENISLIK, cekirdek: [b(4.8)], gmBas: true, galeri: [],
      diger: Array.from({ length: 120 }, (_, i) => b(4.8 + (i % 4) * 1.6)), proje: [],
    };
    const bas = performance.now();
    const plan = katPlaniSec(olcu, () => 20);
    expect(performance.now() - bas).toBeLessThan(1500);
    const yerlesen = plan.seritler.flatMap((s) => s.birimler.filter((u) => u.kaynak === 'diger').map((u) => u.indeks));
    expect(yerlesen).toEqual(Array.from({ length: 120 }, (_, i) => i));
    expect(plan.genislik / plan.derinlik).toBeGreaterThan(0.6);
    expect(plan.genislik / plan.derinlik).toBeLessThan(1.6);
  });

  it('küçük ofis (iki küçük oda) da kareye yakın kalır ve çökmez', () => {
    const y = layout(
      [{ id: 'm', ad: 'M' }],
      [{ id: 'gm', ad: 'GM' }, { id: 'm-oda', ad: 'M', kurum: 'm' }],
      [{ id: 'g', oda: 'gm', tur: 'yonetim' }, { id: 'r', oda: 'm-oda' }],
      [],
    );
    expect(oran(y)).toBeGreaterThanOrEqual(0.6);
    expect(oran(y)).toBeLessThanOrEqual(1.6);
    cakismasiz(y);
  });

  it('katOlcusu: kayıt modu planı değiştirmez (süit ayak izi kişisel odalardan ölçülür)', () => {
    const g = onerilenOfis();
    const a = katOlcusu(coz(g.kurumlar, g.odalar, g.calisanlar, g.projeler));
    const b = katOlcusu(coz(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu: true }));
    expect(b).toEqual(a);
  });
});

// Etiket planı (plan §12.5, v4 §26.5): ≤ 40 DOM hapı, odak dışı kanat tam 1 hap, ortak alan toplu
// hapları, kayıt modunda gerçek ad yok.
import { gosterim } from '@ofis/sahne-model';
import { CEKIRDEK_KANAT, layout, onerilenOfis } from '@ofis/yerlesim';
import type { Yerlesim } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { adlarKur } from '../../src/renderer/sahne/mantik/adlar.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import type { Etiket, EtiketBaglami, KarakterDurumu } from '../../src/renderer/sahne/mantik/etiket.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';
import { genisFixture } from './yardimci.js';

function durumlar(y: Yerlesim): KarakterDurumu[] {
  const sonuc: KarakterDurumu[] = [];
  for (const r of y.yerler) {
    if (r.sahip === null) continue;
    const yan = r.kanatId === null;
    sonuc.push({
      id: r.sahip, kanatId: yan ? null : r.kanatId, bolge: yan ? (r.bolge as 'gecici' | 'salon' | 'arsiv') : null, yolda: false,
      gosterim: gosterim(r.tur === 'kanepe' ? 'salonda' : 'bosta', r.tur === 'kanepe' ? 'kanepe' : 'masa'),
    });
  }
  return sonuc;
}

function baglam(y: Yerlesim, projeler: readonly string[], ek: Partial<EtiketBaglami> = {}, kayitModu = false): EtiketBaglami {
  const ana = y.sinirlar.ana;
  return {
    yerlesim: y, adlar: adlarKur(y, projeler, kayitModu), karakterler: durumlar(y), odakKurum: null,
    kameraHedef: { x: (ana.x0 + ana.x1) / 2, z: 0 }, kameraMesafe: 55, kisaEtiket: false, ...ek,
  };
}

const tohum = onerilenOfis();
const projeler = tohum.projeler.map((p) => p.id);
const yerlesim = layout(tohum.kurumlar, tohum.odalar, tohum.calisanlar, tohum.projeler);

function metinler(plan: readonly Etiket[]): string[] {
  return plan.flatMap((e) => [e.ana, e.ikinci ?? '', e.rozet ?? '']);
}

describe('etiket planı', () => {
  it('önerilen ofiste tümü seçiliyken kanat hapları tam, ortak alan üç toplu hap, ≤ 40', () => {
    const plan = etiketPlani(baglam(yerlesim, projeler));
    expect(plan.length).toBeLessThanOrEqual(BUTCE.domEtiket);
    expect(plan.filter((e) => e.tur === 'bolge').map((e) => e.ana)).toEqual(['Yeni İş / Geçici Ofis · 5', 'Bekleme Salonu · 10', 'Arşiv · 4']);
    const anaKarakter = yerlesim.yerler.filter((r) => r.sahip !== null && r.kanatId !== null).length;
    expect(plan.filter((e) => e.tur === 'karakter')).toHaveLength(anaKarakter);
    expect(plan.some((e) => e.ana === 'Genel Müdür')).toBe(true);
  });

  it('kurum seçilince odak dışı her kanat tam 1 hap; odak kanadı tek tek', () => {
    const plan = etiketPlani(baglam(yerlesim, projeler, { odakKurum: 'ark' }));
    for (const k of yerlesim.kanatlar) {
      const haplar = plan.filter((e) => e.anahtar === `w:${k.id}`);
      expect(haplar).toHaveLength(k.kurumId === 'ark' ? 0 : 1);
    }
    expect(plan.some((e) => e.ana === 'ark-sso')).toBe(true);
    expect(plan.some((e) => e.ana.startsWith('Ortak çekirdek · '))).toBe(true);
  });

  it('kamera ortak alan bloğuna yaklaşınca bölge hapları tek tek adlara açılır', () => {
    const yan = yerlesim.sinirlar.yan;
    const plan = etiketPlani(baglam(yerlesim, projeler, { kameraHedef: { x: (yan.x0 + yan.x1) / 2, z: (yan.z0 + yan.z1) / 2 }, kameraMesafe: 25 }));
    expect(plan.some((e) => e.tur === 'bolge')).toBe(false);
    expect(plan.some((e) => e.ana === 'kampanya-sistemi')).toBe(true);
    expect(plan.find((e) => e.ana === 'kampanya-sistemi')?.soluk).toBe(true);
  });

  it('derin ortak blokta kamera Geçici Ofis\'e odaklanınca pod sahiplerinin adları açılır (yakınlık bölgeye göre)', () => {
    const g = onerilenOfis();
    for (let i = 0; i < 60; i++) g.projeler.push({ id: `ek-${i}`, durum: 'aktif', kurum: 'meanval', oda: 'platformlar' });
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    const yan = y.sinirlar.yan;
    expect(yan.z1 - yan.z0).toBeGreaterThan(2 * (yan.x1 - yan.x0));
    const gecici = y.yanBina.bolgeler.find((b) => b.id === 'gecici')?.sinir;
    if (!gecici) throw new Error('Geçici Ofis yok');
    const kameraHedef = { x: (gecici.x0 + gecici.x1) / 2, z: (gecici.z0 + gecici.z1) / 2 };
    const plan = etiketPlani(baglam(y, g.projeler.map((p) => p.id), { kameraHedef, kameraMesafe: 25 }));
    expect(plan.some((e) => e.tur === 'bolge')).toBe(false);
    for (const p of y.yanBina.podlar) expect(plan.some((e) => e.ana === p.projeId), p.projeId).toBe(true);
    // Uzakta (blok dışında, kanatların batısında) yine bölge hapları.
    const uzakPlan = etiketPlani(baglam(y, g.projeler.map((p) => p.id), { kameraHedef: { x: 0, z: 0 }, kameraMesafe: 25 }));
    expect(uzakPlan.filter((e) => e.tur === 'bolge')).toHaveLength(3);
  });

  it('kısa etiket ikinci satırı gizler; balon her zaman görünür', () => {
    const b = baglam(yerlesim, projeler);
    const karakterler = b.karakterler.map((k) => (k.id === 'ark-sso' ? { ...k, gosterim: gosterim('yaziyor', 'masa', 'dosya yazıyor') } : k));
    const plan = etiketPlani({ ...b, karakterler, kisaEtiket: true });
    expect(plan.find((e) => e.ana === 'ark-sso')?.ikinci).toBe('dosya yazıyor');
    expect(plan.find((e) => e.ana === 'ark-web')?.ikinci).toBeNull();
    expect(etiketPlani(b).find((e) => e.ana === 'ark-web')?.ikinci).toBe('ARK');
  });

  it('120 envanter + 30 yerel + beş kurum fixture: her kamera durumunda ≤ 40 hap', () => {
    const f = genisFixture();
    const y = layout(f.kurumlar, f.odalar, f.calisanlar, f.projeler);
    const ids = f.projeler.filter((p) => p.uzak !== true).map((p) => p.id);
    const yan = y.sinirlar.yan;
    const hedefler = [{ x: 0, z: 0 }, { x: y.sinirlar.ana.x1, z: y.sinirlar.ana.z1 }, { x: (yan.x0 + yan.x1) / 2, z: (yan.z0 + yan.z1) / 2 }];
    for (const kameraHedef of hedefler) {
      for (const kameraMesafe of [15, 40, 120]) {
        for (const odakKurum of [null, 'meanval', 'ark']) {
          const plan = etiketPlani(baglam(y, ids, { kameraHedef, kameraMesafe, odakKurum }));
          expect(plan.length).toBeLessThanOrEqual(BUTCE.domEtiket);
          expect(new Set(plan.map((e) => e.anahtar)).size).toBe(plan.length);
          if (odakKurum !== null) {
            const kanatlar = new Map(durumlar(y).map((d) => [d.id, d.kanatId] as const));
            for (const e of plan) {
              if (e.hedef.tur !== 'karakter') continue;
              const kanat = kanatlar.get(e.hedef.id) ?? null;
              if (kanat !== null) expect(y.kanatlar.find((k) => k.id === kanat)?.kurumId).toBe(odakKurum);
            }
            for (const k of y.kanatlar.filter((r) => r.kurumId !== odakKurum)) {
              expect(plan.filter((e) => e.anahtar === `w:${k.id}`)).toHaveLength(1);
            }
          }
        }
      }
    }
  });

  it('kayıt modunda hiçbir hap proje ya da kurum adı taşımaz; Kişisel kanat yok', () => {
    const y = layout(tohum.kurumlar, tohum.odalar, tohum.calisanlar, tohum.projeler, { kayitModu: true });
    expect(y.kanatlar.some((k) => k.kurumId === 'kisisel')).toBe(false);
    const yasak = [...projeler, ...tohum.kurumlar.map((k) => k.ad)];
    const yan = y.sinirlar.yan;
    for (const ek of [{}, { odakKurum: 'meanval' }, { kameraHedef: { x: (yan.x0 + yan.x1) / 2, z: (yan.z0 + yan.z1) / 2 }, kameraMesafe: 20 }]) {
      const plan = etiketPlani(baglam(y, projeler, ek, true));
      for (const m of metinler(plan)) {
        for (const s of yasak) expect(m.includes(s), `"${m}" içinde "${s}"`).toBe(false);
      }
    }
    expect(adlarKur(y, projeler, true).kanat(CEKIRDEK_KANAT)).toBe('Ortak çekirdek');
  });
});

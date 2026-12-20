// Görünen adlar ve Bekleme Salonu yakın çekim etiketleri (23 Kas 2026): tohum kişilerinin Türkçe adları,
// salon yakın çekiminde (~38 m) hap çakışması ve kamera durunca etiket planının güncel kameradan kurulması.
import { PerspectiveCamera, Vector3 } from 'three';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import type { LayoutGirdisi } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { adlarKur } from '../../src/renderer/sahne/mantik/adlar.js';
import { binaSiniri, cakismaCoz, kesisir, kutuHesapla, odaKapisi, odakOdasi } from '../../src/renderer/sahne/mantik/cakisma.js';
import type { EkranNoktasi } from '../../src/renderer/sahne/mantik/cakisma.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import type { Etiket } from '../../src/renderer/sahne/mantik/etiket.js';
import { VARSAYILAN_KUTUP } from '../../src/renderer/sahne/mantik/kamera.js';
import { PLAN_ARALIGI_MS, planKarari } from '../../src/renderer/sahne/mantik/planZamani.js';
import { KAMERA_FOV } from '../../src/renderer/sahne/mantik/sabitler.js';

const W = 1600;
const H = 906;

describe('tohum kişilerinin görünen adları', () => {
  it('kişisel kanat rolleri Türkçe karakterle yazılır; kimlikler ASCII kalır', () => {
    const g = onerilenOfis();
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    const a = adlarKur(y, [], false);
    expect(['kisisel-asistan', 'cv-duzenleme', 'is-bulma', 'hayat-planlama'].map((id) => a.karakter(id)))
      .toEqual(['Kişisel Asistan', 'CV Düzenleme', 'İş Bulma', 'Hayat Planlama']);
    for (const c of g.calisanlar) expect(c.id).toMatch(/^[a-z0-9-]+$/);
  });
});

/** Salon yakın çekimi: kamera salonun bir noktasına, verilen mesafe ve azimutla bakar. */
function salonPlani(d: SahneDenetcisi, mesafe: number, azimutDerece: number, fx: number, fz: number) {
  const salon = d.yerlesim.yanBina.bolgeler.find((b) => b.id === 'salon');
  if (!salon) throw new Error('salon yok');
  const cx = salon.sinir.x0 + (salon.sinir.x1 - salon.sinir.x0) * fx;
  const cz = salon.sinir.z0 + (salon.sinir.z1 - salon.sinir.z0) * fz;
  const az = (azimutDerece * Math.PI) / 180;
  const yatay = mesafe * Math.sin(VARSAYILAN_KUTUP);
  const kamera = new PerspectiveCamera(KAMERA_FOV, W / H, 0.5, 800);
  kamera.position.set(cx + yatay * Math.sin(az), mesafe * Math.cos(VARSAYILAN_KUTUP), cz + yatay * Math.cos(az));
  kamera.lookAt(new Vector3(cx, 0, cz));
  kamera.updateMatrixWorld();
  const v = new Vector3();
  const izdus = (x: number, y: number, z: number): EkranNoktasi | null => {
    v.set(x, y, z).project(kamera);
    return v.z < 1 && Math.abs(v.x) <= 1.15 && Math.abs(v.y) <= 1.15 ? { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H } : null;
  };
  const ekran = (e: Etiket): EkranNoktasi | null => {
    const n = e.hedef.tur === 'karakter' ? d.basNoktasi(e.hedef.id) : e.hedef;
    return n ? izdus(n.x, n.y, n.z) : null;
  };
  const sinir = binaSiniri(d.yerlesim, (x, y, z) => {
    v.set(x, y, z).project(kamera);
    return v.z < 1 ? { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H } : null;
  });
  const plan = etiketPlani({
    yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
    odakKurum: null, kameraHedef: { x: cx, z: cz }, kameraMesafe: mesafe, kisaEtiket: false,
  });
  const cozum = cakismaCoz(plan, { ekran, odakOda: odakOdasi(d.yerlesim, { x: cx, z: cz }), oda: odaKapisi(d.yerlesim, (id) => d.adlar.oda(id)), sinir });
  return { cozum, ekran };
}

describe('Bekleme Salonu yakın çekim (~38 m)', () => {
  it('kalabalık salonda 34-40 m ve dört azimutta yerleşen haplar çakışmaz; salondakilerin adı açılır', () => {
    const g: LayoutGirdisi = onerilenOfis();
    for (let i = 0; i < 8; i++) g.projeler.push({ id: `bekleyen-proje-${i}`, kurum: 'meanval', durum: 'beklemede' });
    const d = new SahneDenetcisi({ kayitModu: false, girdi: () => g });
    for (let t = 0; t < 2000; t += 50) d.adim(50);
    const salondakiler = new Set(d.karakterDurumlari().filter((k) => k.bolge === 'salon').map((k) => `k:${k.id}`));
    for (const mesafe of [34, 36, 38, 39.5]) for (const az of [-60, -20, 30, 180]) for (const f of [0.25, 0.5, 0.75]) {
      const { cozum, ekran } = salonPlani(d, mesafe, az, 0.5, f);
      const kutular = cozum.flatMap((e) => {
        const n = ekran(e);
        return n ? [kutuHesapla(n, e)] : [];
      });
      const cakisan = kutular.filter((a, i) => kutular.some((b, j) => j > i && kesisir(a, b)));
      expect(cakisan, `${mesafe} m, ${az}°, ${f}`).toHaveLength(0);
      expect(cozum.some((e) => salondakiler.has(e.anahtar)), `${mesafe} m, ${az}°, ${f}`).toBe(true);
    }
    d.birak();
  });
});

describe('etiket planı zamanlaması: kamera durunca son plan güncel kameradan', () => {
  /**
   * Kare döngüsü benzetimi (frameloop="demand"): kamera 300 ms boyunca her karede değişir ve durur. Odak dışı
   * pencerede nefes karesi yoktur; hareket bitince yalnız `kareIste` yeni kare doğurur.
   */
  function benzet(): { planKamerasi: string | null; sonKamera: string; kare: number } {
    const z = { gecersiz: false, sonPlan: 0, planKamerasi: null as string | null };
    let kamera = 'k0';
    let kare = 0;
    let istendi = true;
    for (let t = 0; istendi && t < 5000; t += 16) {
      const hareket = t <= 300;
      if (hareket) kamera = `k${t}`;
      kare += 1;
      const karar = planKarari(z, t, kamera);
      if (karar.planla) Object.assign(z, { gecersiz: false, sonPlan: t, planKamerasi: kamera });
      istendi = hareket || karar.kareIste;
    }
    return { planKamerasi: z.planKamerasi, sonKamera: kamera, kare };
  }

  it('hareketin son karesi kısılsa da durduktan sonra bir plan daha kurulur; döngü kendiliğinden biter', () => {
    const s = benzet();
    expect(s.planKamerasi).toBe(s.sonKamera);
    expect(s.kare).toBeLessThan(Math.ceil((300 + PLAN_ARALIGI_MS) / 16) + 4);
  });

  it('kamera aynıyken kısılan karede ek kare istenmez; geçersiz plan hemen kurulur', () => {
    expect(planKarari({ gecersiz: false, sonPlan: 100, planKamerasi: 'a' }, 150, 'a')).toEqual({ planla: false, kareIste: false });
    expect(planKarari({ gecersiz: true, sonPlan: 100, planKamerasi: 'a' }, 101, 'a').planla).toBe(true);
    expect(planKarari({ gecersiz: false, sonPlan: 100, planKamerasi: 'a' }, 100 + PLAN_ARALIGI_MS + 1, 'a').planla).toBe(true);
  });
});

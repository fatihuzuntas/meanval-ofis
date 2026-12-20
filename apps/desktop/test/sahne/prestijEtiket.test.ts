// Canlı tur 5 bulgu 9: Selvi prestij odasının kapı hapı sahnede yoktu, diğer üç prestij odası etiketliydi; boş
// "Yeni İş / Geçici Ofis — boş" hapı çakışmada "Yeni İş …" diye kesiliyordu.
// Kök neden: oda hapı en düşük öncelikte (5) ve kaydırılamıyor; Selvi kapısı "Satış · 3" toplu hapıyla çakışınca
// düşüyordu (bütçe değil). Bölge hapının kısa biçimi genel 9 harf kırpmasıydı; " — boş"/sayı bilgisi kayboluyordu.
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { LayoutGirdisi } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { binaSiniri, cakismaCoz, odaKapisi, odakOdasi, type EkranNoktasi } from '../../src/renderer/sahne/mantik/cakisma.js';
import { etiketPlani, type Etiket } from '../../src/renderer/sahne/mantik/etiket.js';
import { kadrajHesapla } from '../../src/renderer/sahne/mantik/kamera.js';
import { KAMERA_FOV } from '../../src/renderer/sahne/mantik/sabitler.js';

/** Canlı tur 5'in kanarya ofisi (dört prestijli kurum + Meanval'in Satış/Mühendislik odaları). */
const girdi = (gecici: boolean): LayoutGirdisi => ({
  kurumlar: [
    { id: 'meanval', ad: 'Meanval', renk: '#2F80ED', prestijli: true, amblem: 'meanval' },
    { id: 'ark', ad: 'ARK', renk: '#27AE60', prestijli: true, amblem: 'ark' },
    { id: 'selvi', ad: 'Selvi', renk: '#F2994A', prestijli: true, amblem: 'selvi' },
    { id: 'atlas', ad: 'Atlas', renk: '#9B51E0', prestijli: true, amblem: 'atlas' },
    { id: 'kisisel', ad: 'Kişisel', renk: '#56CCF2' },
    { id: 'kanaryakurum', ad: 'KanaryaKurumAdi', renk: '#BB6BD9' },
  ],
  odalar: [
    { id: 'kariyer', ad: 'Kariyer', kurum: 'kisisel' }, { id: 'planlama', ad: 'Kişisel Asistan & Hayat Planlama', kurum: 'kisisel' },
    { id: 'satis', ad: 'Satış', kurum: 'meanval' }, { id: 'muhendislik', ad: 'Mühendislik', kurum: 'meanval' },
    { id: 'ortak-1', ad: 'Proje Odası 1', tur: 'ortak-proje' },
  ],
  calisanlar: [
    { id: 'gm', oda: 'muhendislik', tur: 'yonetim' }, { id: 'is-kabul', oda: 'satis' }, { id: 'kodcu', oda: 'muhendislik' },
    { id: 'arastirmaci', oda: 'muhendislik' }, { id: 'kisisel-asistan', oda: 'planlama' }, { id: 'is-bulma', oda: 'kariyer' },
  ],
  projeler: [
    { id: 'crm-vitrin', kurum: 'meanval', durum: 'aktif' }, { id: 'kanarya-proje', kurum: 'kanaryakurum', durum: 'aktif' },
    { id: 'kanarya-kotu', kurum: 'kanaryakurum', durum: 'aktif' }, { id: 'kanaryayeni', kurum: 'meanval', durum: 'aktif' },
    ...(gecici ? [{ id: 'kanaryagecici', kurum: 'meanval', durum: 'gecici' as const }] : []),
  ],
});

function coz(W: number, H: number, gecici = false): { plan: Etiket[]; cozum: Etiket[]; prestij: string[] } {
  const d = new SahneDenetcisi({ kayitModu: false, girdi: () => girdi(gecici) });
  d.adim(16);
  const y = d.yerlesim;
  const k = kadrajHesapla(y.sinirlar.ana, W / H);
  const c = new PerspectiveCamera(KAMERA_FOV, W / H, 0.5, 800);
  c.position.set(...k.konum);
  c.lookAt(...k.hedef);
  c.updateMatrixWorld();
  const izdus = (x: number, yy: number, z: number): EkranNoktasi | null => {
    const q = new Vector3(x, yy, z).project(c);
    return q.z < 1 ? { x: (q.x * 0.5 + 0.5) * W, y: (-q.y * 0.5 + 0.5) * H } : null;
  };
  const ekran = (e: Etiket): EkranNoktasi | null => {
    const n = e.hedef.tur === 'karakter' ? d.basNoktasi(e.hedef.id) : new Vector3(e.hedef.x, e.hedef.y, e.hedef.z);
    return n ? izdus(n.x, n.y, n.z) : null;
  };
  const plan = etiketPlani({
    yerlesim: y, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
    odakKurum: null, kameraHedef: { x: k.hedef[0], z: k.hedef[2] }, kameraMesafe: k.mesafe, kisaEtiket: false,
  });
  const cozum = cakismaCoz(plan, {
    ekran, odakOda: odakOdasi(y, { x: k.hedef[0], z: k.hedef[2] }), oda: odaKapisi(y, (id) => d.adlar.oda(id)), sinir: binaSiniri(y, izdus),
  });
  const prestij = y.odalar.filter((o) => o.prestijli).map((o) => `o:${o.id}`);
  d.birak();
  return { plan, cozum, prestij };
}

describe('Prestij odası kapı hapı (canlı 5 bulgu 9)', () => {
  it.each([[1380, 680], [1400, 850], [1100, 700], [900, 700]])('%ix%i: dört prestij odasının dördü de etiketli', (W, H) => {
    const { cozum, prestij } = coz(W, H);
    expect(prestij).toHaveLength(4);
    const gorunen = new Set(cozum.map((e) => e.anahtar));
    expect(prestij.filter((a) => !gorunen.has(a))).toEqual([]);
    // Prestij hapı öne alınınca komşu kapıdaki "Satış · 3" toplu hapı düşmez (son çare aşağı kayar).
    expect(gorunen.has('t:satis')).toBe(true);
  });

  it('bütçe darsa oda hapları arasında önce prestij odaları yer alır', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: () => girdi(false) });
    d.adim(16);
    const y = d.yerlesim;
    const temel = {
      yerlesim: y, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(), odakKurum: null,
      kameraHedef: { x: y.sinirlar.ana.x0, z: y.sinirlar.ana.z0 }, kameraMesafe: 60, kisaEtiket: false,
    };
    const odasiz = etiketPlani(temel).filter((e) => e.tur !== 'oda').length;
    const plan = etiketPlani({ ...temel, butce: odasiz + 4 });
    const prestij = new Set(y.odalar.filter((o) => o.prestijli).map((o) => `o:${o.id}`));
    expect(plan.filter((e) => e.tur === 'oda').map((e) => e.anahtar).every((a) => prestij.has(a))).toBe(true);
    expect(plan.filter((e) => e.tur === 'oda')).toHaveLength(4);
    d.birak();
  });
});

describe('Boş bölge hapı çakışmada anlamını korur (canlı 5 bulgu 9)', () => {
  // Planlayıcının ürettiği gerçek boş bölge hapı (yalnız çapası sentetik ekrana konur).
  const bolge = (): Etiket => {
    const b = coz(1400, 850).plan.find((e) => e.anahtar === 'b:gecici');
    if (b === undefined) throw new Error('bölge hapı yok');
    expect(b.ana).toBe('Yeni İş / Geçici Ofis — boş');
    return { ...b, hedef: { tur: 'nokta', x: 0, y: 0, z: 0 } };
  };
  const engel = (x: number): Etiket => ({
    anahtar: `e:${x}`, tur: 'uygulama', ana: 'Çalışıyor', ikinci: null, nokta: null, rozet: null, soluk: false,
    hedef: { tur: 'nokta', x, y: 0, z: 0 },
  });

  it('tam ad sığmayınca "Yeni İş …" değil, kısa ad + "— boş" gösterilir', () => {
    // Bölge çapası x=500; tam ad (~210 px) iki yandaki haplara değer, kısa biçim (~110 px) aralığa sığar.
    const ekran = (e: Etiket): EkranNoktasi => ({ x: e.hedef.tur === 'nokta' ? 500 + e.hedef.x : 0, y: 300 });
    const plan = [engel(-130), engel(130), bolge()];
    const cozum = cakismaCoz(plan, { ekran, odakOda: null, oda: () => null });
    const b = cozum.find((e) => e.anahtar === 'b:gecici');
    expect(b?.ana).toBe('Yeni İş — boş');
  });
});

// Kraker'in görünümü (30 Kas 2026): gri Scottish Fold. Düz mavi-gri tüy (çizgisiz), açık ağız ve göğüs, koyu kuyruk
// ucu; yuvarlak tombul baş ve gövde, öne ve aşağı katlanmış küçük basık kulaklar, kısa kalın kuyruk, iri bakır gözler.
// Her poz ilkel geometriden tek birleşik, köşe renkli geometri (tek çizim çağrısı); minder ayrı tek mesh.
import {
  BufferAttribute, Color, ConeGeometry, CylinderGeometry, Euler, Group, Matrix4, Mesh, MeshLambertMaterial, Quaternion,
  SphereGeometry, TorusGeometry, Vector3,
} from 'three';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { birak } from './kume.js';

export const KEDI_RENK = {
  tuy: '#8a8f96',
  acik: '#a9adb3',
  koyu: '#6c7178',
  goz: '#c8852e',
  gozBebegi: '#16130f',
  burun: '#8e6f73',
  minder: '#b5838d',
  minderKenar: '#8f5f6b',
} as const;

/** Yürüyüşün iki adım karesi, oturuş ve kıvrılmış uyku. */
export type KediPozu = 'adimA' | 'adimB' | 'oturuyor' | 'uyuyor';
/** Minder üstündeki kedinin yüksekliği. */
export const MINDER_Y = 0.06;

interface Parca {
  readonly renk: string;
  readonly geo: BufferGeometry;
}
type Ekle = (renk: string, geo: BufferGeometry, m?: Matrix4) => void;

const m4 = (p: Vector3, r: Euler = new Euler(), s: Vector3 = new Vector3(1, 1, 1)): Matrix4 =>
  new Matrix4().compose(p, new Quaternion().setFromEuler(r), s);
const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const kure = (r: number): BufferGeometry => new SphereGeometry(r, 12, 9);

/** Baş (merkez orijin, yüz +z): tombul yuvarlak, ağız, burun, gözler ve katlı kulaklar. */
function bas(ekle: Ekle, uyku: boolean): void {
  const R = KEDI_RENK;
  ekle(R.tuy, kure(0.1), m4(v(0, 0, 0), undefined, v(1.1, 0.95, 0.95)));
  ekle(R.acik, kure(0.045), m4(v(0, -0.03, 0.08), undefined, v(1.35, 0.8, 0.9)));
  ekle(R.burun, new SphereGeometry(0.012, 6, 4), m4(v(0, -0.012, 0.118)));
  for (const s of [-1, 1]) {
    if (uyku) {
      ekle(R.gozBebegi, new CylinderGeometry(0.003, 0.003, 0.04, 4), m4(v(s * 0.042, 0.012, 0.087), new Euler(0, 0, Math.PI / 2 + s * 0.15)));
    } else {
      ekle(R.goz, new SphereGeometry(0.025, 10, 8), m4(v(s * 0.043, 0.014, 0.076), undefined, v(1, 1, 0.6)));
      ekle(R.gozBebegi, new SphereGeometry(0.011, 6, 4), m4(v(s * 0.043, 0.014, 0.091), undefined, v(0.7, 1, 0.5)));
    }
    // Katlı kulak: ucu öne ve aşağı bakan basık kama, başın üstüne yatık.
    const kulak = new ConeGeometry(0.036, 0.055, 4).rotateX(Math.PI / 2 + 0.55).scale(1, 0.45, 1);
    ekle(R.tuy, kulak, m4(v(s * 0.05, 0.078, 0.01), new Euler(0, s * 0.3, s * 0.25)));
  }
}

/** Bacak: kalçadan aşağı, `aci` ile öne/arkaya; ucunda açık pati. */
function bacak(ekle: Ekle, x: number, z: number, boy: number, aci: number): void {
  const govde = m4(v(x, boy, z), new Euler(aci, 0, 0));
  ekle(KEDI_RENK.tuy, new CylinderGeometry(0.034, 0.03, boy, 8).translate(0, -boy / 2, 0), govde);
  ekle(KEDI_RENK.acik, kure(0.03), govde.clone().multiply(m4(v(0, -boy + 0.012, 0.008), undefined, v(1, 0.6, 1.2))));
}

/** Kısa kalın kuyruk ve koyu ucu; `yon` kuyruğun eğimi (x ekseni etrafında). */
function kuyruk(ekle: Ekle, kok: Vector3, aci: number): void {
  const yon = v(0, 1, 0).applyEuler(new Euler(aci, 0, 0));
  ekle(KEDI_RENK.tuy, new CylinderGeometry(0.036, 0.04, 0.16, 8), m4(kok.clone().addScaledVector(yon, 0.08), new Euler(aci, 0, 0)));
  ekle(KEDI_RENK.koyu, kure(0.037), m4(kok.clone().addScaledVector(yon, 0.16)));
}

/** Pozun parçaları (zemin orijin, yüz +z). */
export function kediParcalari(poz: KediPozu): Parca[] {
  const l: Parca[] = [];
  const ekle: Ekle = (renk, geo, m) => { l.push({ renk, geo: m ? geo.applyMatrix4(m) : geo }); };
  const R = KEDI_RENK;
  const cerceveli = (c: Matrix4): Ekle => (renk, geo, m) => ekle(renk, geo, m ? c.clone().multiply(m) : c);
  if (poz === 'uyuyor') {
    // Kıvrılmış: basık yuvarlak gövde, öne sokulmuş baş, gövdeyi saran kuyruk.
    ekle(R.tuy, new SphereGeometry(0.16, 14, 9), m4(v(0, 0.085, 0), undefined, v(1.1, 0.55, 1)));
    ekle(R.acik, kure(0.07), m4(v(0.06, 0.07, 0.11), undefined, v(1.2, 0.6, 0.8)));
    bas(cerceveli(m4(v(0.09, 0.115, 0.12), new Euler(0.25, 0.6, -0.35), v(0.95, 0.95, 0.95))), true);
    ekle(R.tuy, new TorusGeometry(0.165, 0.034, 6, 14, Math.PI * 0.95), m4(v(0, 0.04, 0), new Euler(Math.PI / 2, 0, -0.2)));
    ekle(R.koyu, kure(0.036), m4(v(-0.06, 0.045, 0.16)));
    return l;
  }
  if (poz === 'oturuyor') {
    // Dik oturuş: eğik gövde, kalça yuvarlakları, düz ön bacaklar, kuyruk yerde yana kıvrık.
    ekle(R.tuy, kure(0.13), m4(v(0, 0.17, -0.03), new Euler(-0.65, 0, 0), v(1, 0.9, 1.35)));
    ekle(R.acik, kure(0.075), m4(v(0, 0.2, 0.08), undefined, v(1, 1.3, 0.7)));
    for (const s of [-1, 1]) {
      ekle(R.tuy, kure(0.075), m4(v(s * 0.075, 0.075, -0.09), undefined, v(0.9, 0.9, 1.3)));
      bacak(ekle, s * 0.05, 0.08, 0.16, 0);
    }
    bas(cerceveli(m4(v(0, 0.37, 0.09))), false);
    ekle(R.tuy, new TorusGeometry(0.15, 0.034, 6, 12, Math.PI * 0.7), m4(v(0, 0.035, -0.04), new Euler(Math.PI / 2, 0, Math.PI * 0.1)));
    ekle(R.koyu, kure(0.036), m4(v(-0.12, 0.035, 0.06)));
    return l;
  }
  // Ayakta/yürüyüş: tombul yatay gövde; çapraz bacak çiftleri adım karesine göre öne/arkaya.
  const a = poz === 'adimA' ? 0.35 : -0.35;
  ekle(R.tuy, kure(0.13), m4(v(0, 0.2, 0), undefined, v(1, 0.85, 1.75)));
  ekle(R.acik, kure(0.08), m4(v(0, 0.18, 0.16), undefined, v(1, 1, 0.8)));
  bacak(ekle, -0.065, 0.12, 0.15, a);
  bacak(ekle, 0.065, 0.12, 0.15, -a);
  bacak(ekle, -0.07, -0.13, 0.15, -a);
  bacak(ekle, 0.07, -0.13, 0.15, a);
  bas(cerceveli(m4(v(0, 0.31, 0.25))), false);
  kuyruk(ekle, v(0, 0.22, -0.2), -1.05);
  return l;
}

function birlestir(parcalar: readonly Parca[]): BufferGeometry {
  const renk = new Color();
  const geolar = parcalar.map((p) => {
    const g = p.geo;
    const n = g.getAttribute('position').count;
    const dizi = new Float32Array(n * 3);
    renk.set(p.renk);
    for (let i = 0; i < n; i++) dizi.set([renk.r, renk.g, renk.b], i * 3);
    g.setAttribute('color', new BufferAttribute(dizi, 3));
    return g;
  });
  const geo = mergeGeometries(geolar, false);
  for (const g of geolar) g.dispose();
  if (geo === null) throw new Error('Kedi geometrisi birleştirilemedi');
  return geo;
}

/** Yuvarlak minder: taban ve kabarık kenar. */
function minderGeo(): BufferGeometry {
  return birlestir([
    { renk: KEDI_RENK.minder, geo: new CylinderGeometry(0.3, 0.32, 0.07, 20).translate(0, 0.035, 0) },
    { renk: KEDI_RENK.minderKenar, geo: new TorusGeometry(0.28, 0.05, 6, 20).rotateX(Math.PI / 2).translate(0, 0.07, 0) },
  ]);
}

export interface KediGorunumu {
  readonly grup: Group;
  readonly kedi: Mesh;
  readonly minder: Mesh;
  readonly pozlar: Readonly<Record<KediPozu, BufferGeometry>>;
}

export function kediKur(): KediGorunumu {
  const pozlar: Record<KediPozu, BufferGeometry> = {
    adimA: birlestir(kediParcalari('adimA')),
    adimB: birlestir(kediParcalari('adimB')),
    oturuyor: birlestir(kediParcalari('oturuyor')),
    uyuyor: birlestir(kediParcalari('uyuyor')),
  };
  const malzeme = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const kedi = new Mesh(pozlar.uyuyor, malzeme);
  kedi.name = 'kedi';
  const minder = new Mesh(minderGeo(), malzeme);
  minder.name = 'kedi-minder';
  const grup = new Group();
  grup.name = 'kedi-kabi';
  grup.add(minder, kedi);
  return { grup, kedi, minder, pozlar };
}

/** Takılı olmayan poz geometrileri dahil hepsini bırakır. */
export function kediBirak(g: KediGorunumu): void {
  g.grup.removeFromParent();
  for (const geo of Object.values(g.pozlar)) if (geo !== g.kedi.geometry) geo.dispose();
  birak(g.grup);
}

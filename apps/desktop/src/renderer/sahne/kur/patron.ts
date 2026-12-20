// Patron görünümü (22 Kas 2026): ilkel geometriden tek birleşik, köşe renkli mesh (tek çizim çağrısı).
// Tam kel baş (saç yok), kısa koyu kahve dolu sakal ve bıyık, ince siyah dikdörtgen çerçeveli gözlük
// (cam yok, gözler görünür), açık/zeytin ten, açık önlü lacivert ceket altında açık mavi yakalı gömlek, kravat yok,
// koyu pantolon. Oturuş ölçüleri karakter kümesiyle aynı; masaya dönük, klavyede eller.
import {
  BoxGeometry, BufferAttribute, CapsuleGeometry, Color, CylinderGeometry, Euler, Matrix4, Mesh, MeshLambertMaterial,
  Quaternion, SphereGeometry, Vector3,
} from 'three';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MASA_YUKSEKLIK, OTURMA_YUKSEKLIK, RENK } from '../mantik/sabitler.js';
import { koltukGeo, laptopEkranGeo, laptopGeo, uzuvGeo } from './geometri.js';

export const PATRON_RENK = {
  ten: '#dcaa84',
  sakal: '#3a2a1f',
  goz: '#1d1714',
  cerceve: '#0b0c0e',
  ceket: '#24375f',
  yaka: '#2b4171',
  gomlek: '#a9c9ec',
  pantolon: '#2a2e36',
  ayakkabi: '#15171b',
  ekran: '#9cc3e6',
} as const;

export interface PatronParcasi {
  readonly ad: string;
  readonly renk: string;
  readonly geo: BufferGeometry;
}

const GOVDE_EGIM = 0.08;
const BAS_EGIM = -0.23;
const KOL_ACI = 1.1;
const BACAK_ACI = 1.5;
const OMUZ = new Vector3(0.23, 0.56, 0);
const BOYUN_Y = 0.9;
/** Ceketin ön açıklığının yarı açısı (rad). */
const ACIKLIK = 0.36;
const CERCEVE = { en: 0.078, boy: 0.052, kalinlik: 0.011, derinlik: 0.012, x: 0.052, y: 0.022, z: 0.152, donus: 0.3 } as const;

const m4 = (p: Vector3, r: Euler = new Euler(), s: Vector3 = new Vector3(1, 1, 1)): Matrix4 =>
  new Matrix4().compose(p, new Quaternion().setFromEuler(r), s);
const kutu = (w: number, h: number, d: number): BufferGeometry => new BoxGeometry(w, h, d);

/** İki nokta arasında ince çubuk (gözlük sapı). */
function cubuk(a: Vector3, b: Vector3, kalinlik: number): { geo: BufferGeometry; m: Matrix4 } {
  const yon = b.clone().sub(a);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), yon.clone().normalize());
  const m = new Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new Vector3(1, 1, 1));
  return { geo: kutu(kalinlik, kalinlik, yon.length()), m };
}

/** Baş parçaları (baş merkezi orijin, yüz +z). */
function basParcalari(ekle: (ad: string, renk: string, geo: BufferGeometry, m?: Matrix4) => void): void {
  const R = PATRON_RENK;
  ekle('bas', R.ten, new SphereGeometry(0.15, 18, 14));
  for (const s of [-1, 1]) {
    ekle('kulak', R.ten, new SphereGeometry(0.035, 8, 6), m4(new Vector3(s * 0.148, 0, -0.01), undefined, new Vector3(0.55, 1, 0.8)));
    ekle('goz', R.goz, new SphereGeometry(0.017, 8, 6), m4(new Vector3(s * 0.052, 0.022, 0.133)));
    ekle('kas', R.sakal, kutu(0.055, 0.012, 0.02), m4(new Vector3(s * 0.052, 0.064, 0.13), new Euler(0, 0, -s * 0.08)));
    ekle('favori', R.sakal, kutu(0.022, 0.075, 0.05), m4(new Vector3(s * 0.146, -0.005, 0.035)));
  }
  ekle('burun', R.ten, kutu(0.03, 0.045, 0.035), m4(new Vector3(0, -0.006, 0.148)));
  // Dolu kısa sakal: çene ve yanakları saran yarım kabuk + çene dolgunluğu; üstünde bıyık.
  ekle('sakal', R.sakal, new SphereGeometry(0.16, 18, 8, -0.08 * Math.PI, 1.16 * Math.PI, 0.56 * Math.PI, 0.44 * Math.PI));
  ekle('sakal', R.sakal, new SphereGeometry(0.06, 10, 8), m4(new Vector3(0, -0.125, 0.085), undefined, new Vector3(1.3, 0.8, 1)));
  ekle('biyik', R.sakal, kutu(0.088, 0.022, 0.025), m4(new Vector3(0, -0.045, 0.15)));
  // Gözlük: yalnız ince siyah dikdörtgen çerçeve (cam yok), köprü ve saplar.
  const c = CERCEVE;
  for (const s of [-1, 1]) {
    const merkez = m4(new Vector3(s * c.x, c.y, c.z), new Euler(0, s * c.donus, 0));
    const yari = { x: c.en / 2 - c.kalinlik / 2, y: c.boy / 2 - c.kalinlik / 2 };
    for (const dy of [-yari.y, yari.y]) ekle('gozluk-cerceve', R.cerceve, kutu(c.en, c.kalinlik, c.derinlik), merkez.clone().multiply(m4(new Vector3(0, dy, 0))));
    for (const dx of [-yari.x, yari.x]) ekle('gozluk-cerceve', R.cerceve, kutu(c.kalinlik, c.boy, c.derinlik), merkez.clone().multiply(m4(new Vector3(dx, 0, 0))));
    const dis = new Vector3(s * (c.en / 2), yari.y, 0).applyMatrix4(merkez);
    const sap = cubuk(dis, new Vector3(s * 0.149, 0.03, -0.01), 0.009);
    ekle('gozluk-sap', R.cerceve, sap.geo, sap.m);
  }
  ekle('gozluk-cerceve', R.cerceve, kutu(0.03, 0.009, c.derinlik), m4(new Vector3(0, c.y + 0.008, c.z + 0.004)));
}

/** Gövde parçaları (kalça orijin): gömlek kapsülü, önü açık ceket, yakalar, gömlek yakası, boyun. */
function govdeParcalari(ekle: (ad: string, renk: string, geo: BufferGeometry, m?: Matrix4) => void): void {
  const R = PATRON_RENK;
  ekle('gomlek', R.gomlek, new CapsuleGeometry(0.17, 0.3, 4, 12).translate(0, 0.32, 0));
  ekle('ceket', R.ceket, new CylinderGeometry(0.179, 0.184, 0.44, 18, 1, true, ACIKLIK, Math.PI * 2 - 2 * ACIKLIK).translate(0, 0.25, 0));
  ekle('ceket', R.ceket, new SphereGeometry(0.179, 18, 6, Math.PI / 2 + ACIKLIK, Math.PI * 2 - 2 * ACIKLIK, 0, Math.PI / 2).translate(0, 0.47, 0));
  // Yakalar: açıklığı V'ye çeviren ceket renginde geniş şeritler (alt uç ortada, üst uç omza doğru açılır).
  const egim = Math.atan2(0.06, 0.43);
  for (const s of [-1, 1]) {
    ekle('yaka', R.yaka, kutu(0.075, 0.44, 0.014), m4(new Vector3(s * 0.067, 0.265, 0.171), new Euler(0, s * 0.35, -s * egim, 'YXZ')));
    ekle('gomlek-yaka', R.gomlek, kutu(0.06, 0.04, 0.012), m4(new Vector3(s * 0.035, 0.64, 0.075), new Euler(-0.5, s * 0.5, s * 0.6, 'YXZ')));
  }
  ekle('gomlek-yaka', R.gomlek, new CylinderGeometry(0.068, 0.074, 0.06, 12, 1, true).translate(0, 0.66, 0));
  ekle('boyun', R.ten, new CylinderGeometry(0.055, 0.058, 0.2, 10).translate(0, 0.72, 0));
}

/** Patronun tüm parçaları (koltuk zemini orijin, yüz +z); testler adlara ve renklere bakar. */
export function patronParcalari(): PatronParcasi[] {
  const l: PatronParcasi[] = [];
  const govde = m4(new Vector3(0, OTURMA_YUKSEKLIK, 0), new Euler(GOVDE_EGIM, 0, 0));
  const bas = govde.clone().multiply(m4(new Vector3(0, BOYUN_Y, 0), new Euler(BAS_EGIM, 0, 0)));
  const ekleIle = (cerceve: Matrix4) => (ad: string, renk: string, geo: BufferGeometry, m?: Matrix4): void => {
    l.push({ ad, renk, geo: geo.applyMatrix4(m ? cerceve.clone().multiply(m) : cerceve) });
  };
  const yerel = ekleIle(new Matrix4());
  const R = PATRON_RENK;
  yerel('koltuk', RENK.koltuk, koltukGeo());
  yerel('laptop', RENK.laptop, laptopGeo(), m4(new Vector3(0, MASA_YUKSEKLIK, 0.72)));
  yerel('laptop-ekran', R.ekran, laptopEkranGeo(), m4(new Vector3(0, MASA_YUKSEKLIK, 0.72)));
  govdeParcalari(ekleIle(govde));
  basParcalari(ekleIle(bas));
  for (const s of [-1, 1]) {
    const kol = govde.clone().multiply(m4(OMUZ.clone().setX(s * OMUZ.x), new Euler(-KOL_ACI, 0, s * 0.06)));
    const k = ekleIle(kol);
    k('kol', R.ceket, uzuvGeo(0.1, 0.52));
    k('manset', R.gomlek, kutu(0.095, 0.035, 0.095), m4(new Vector3(0, -0.53, 0)));
    k('el', R.ten, kutu(0.075, 0.09, 0.055), m4(new Vector3(0, -0.6, 0)));
    const kalca = new Vector3(s * 0.09, OTURMA_YUKSEKLIK, 0);
    yerel('uyluk', R.pantolon, uzuvGeo(0.13, 0.42), m4(kalca, new Euler(-BACAK_ACI, 0, 0)));
    const diz = new Vector3(0, -0.42, 0).applyEuler(new Euler(-BACAK_ACI, 0, 0)).add(kalca);
    yerel('baldir', R.pantolon, uzuvGeo(0.12, 0.42), m4(diz));
    yerel('ayakkabi', R.ayakkabi, kutu(0.12, 0.07, 0.22), m4(new Vector3(diz.x, 0.035, diz.z + 0.05)));
  }
  return l;
}

/** Baş merkezinin yerel konumu (etiket çapası ve testler için). */
export function patronBasMerkezi(): Vector3 {
  return new Vector3(0, BOYUN_Y, 0).applyEuler(new Euler(GOVDE_EGIM, 0, 0)).add(new Vector3(0, OTURMA_YUKSEKLIK, 0));
}

/** Tek mesh: parçalar köşe rengiyle birleşir. Ad, userData ya da metin taşımaz. */
export function patronKur(): Mesh {
  const parcalar = patronParcalari();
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
  if (geo === null) throw new Error('Patron geometrisi birleştirilemedi');
  const mesh = new Mesh(geo, new MeshLambertMaterial({ color: 0xffffff, vertexColors: true }));
  mesh.name = 'patron';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

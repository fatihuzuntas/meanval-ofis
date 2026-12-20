// Prosedürel karakterler (plan §12.4): her gövde parçası türü tek InstancedMesh; iskelet yok,
// animasyon parça matrislerinin kare başına yazılmasıdır. Yalnız hareket edenler güncellenir.
import {
  Color, Euler, Group, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial, Quaternion, Vector3,
} from 'three';
import type { BufferGeometry, Material } from 'three';
import type { PozParam } from '../mantik/poz.js';
import { karakterVaryanti, SAC_VARYANT_SAYISI, SAPKA_VARYANT_SAYISI } from '../mantik/renk.js';
import { PARILTI_RENGI } from '../mantik/parilti.js';
import { RENK } from '../mantik/sabitler.js';
import { basGeo, birimKutu, blobGeo, gozlukGeo, govdeGeo, sacGeo, sapkaGeo, uzuvGeo } from './geometri.js';
import type { KarakterAyrintisi } from './geometri.js';

const UYLUK = 0.42;
const BALDIR = 0.42;
const KALCA_ARALIK = 0.09;
const OMUZ_Y = 0.56;
const OMUZ_ARALIK = 0.23;
const BOYUN_Y = 0.78;
const PANTOLON = '#2f3540';
/** Bu sayının üstünde karakter parçaları az ayrıntıyla kurulur (bulgu P2-9: 120 projede üçgen bütçesi). */
export const KALABALIK_ESIK = 120;

export interface KarakterTanimi {
  readonly id: string;
  /** Gömlek = ekip rengi. */
  readonly gomlek: string;
  readonly gm: boolean;
}

interface Parca {
  readonly mesh: InstancedMesh;
  /** Karakter başına örnek sayısı. */
  readonly kat: number;
}

const tm = new Matrix4();
const taban = new Matrix4();
const gm = new Matrix4();
const q = new Quaternion();
const q2 = new Quaternion();
const e = new Euler();
const v = new Vector3();
const bir = new Vector3(1, 1, 1);
const YUKARI = new Vector3(0, 1, 0);
const sifir = new Vector3(0, 0, 0);
const renk = new Color();
const parilti = new Color(PARILTI_RENGI);

function kume(ad: string, geo: BufferGeometry, mat: Material, kapasite: number, golge = false): InstancedMesh {
  const m = new InstancedMesh(geo, mat, Math.max(1, kapasite));
  m.name = ad;
  m.castShadow = golge;
  m.count = kapasite;
  m.frustumCulled = false;
  return m;
}

export class KarakterKumesi {
  readonly grup = new Group();
  readonly #idler: readonly string[];
  readonly #indeks = new Map<string, number>();
  readonly #govde: Parca;
  readonly #bas: Parca;
  readonly #kol: Parca;
  readonly #uyluk: Parca;
  readonly #baldir: Parca;
  readonly #blob: Parca;
  readonly #kutu: Parca;
  readonly #gozluk: Parca;
  readonly #basUstu: Parca[] = [];
  /** Karakter → (baş üstü mesh sırası, o mesh içindeki örnek). */
  readonly #basUstuYeri = new Map<number, { mesh: number; i: number }>();
  readonly #gmIndeks: number;
  /** Karakter başına gömlek rengi ve son yazılan parıltı oranı (yanıp sönme). */
  readonly #gomlek: Color[] = [];
  readonly #oran: number[] = [];
  #renkKirli = false;

  constructor(tanimlar: readonly KarakterTanimi[]) {
    this.grup.name = 'karakterler';
    this.#idler = tanimlar.map((t) => t.id);
    tanimlar.forEach((t, i) => this.#indeks.set(t.id, i));
    const n = tanimlar.length;
    const ay: KarakterAyrintisi = n > KALABALIK_ESIK ? 'az' : 'tam';
    const lambert = (c: number | string) => new MeshLambertMaterial({ color: c });
    const beyaz = () => lambert(0xffffff);
    this.#govde = { mesh: kume('k:govde', govdeGeo(ay), beyaz(), n), kat: 1 };
    this.#bas = { mesh: kume('k:bas', basGeo(ay), beyaz(), n), kat: 1 };
    this.#kol = { mesh: kume('k:kol', uzuvGeo(0.09, 0.56), beyaz(), n * 2), kat: 2 };
    this.#uyluk = { mesh: kume('k:uyluk', uzuvGeo(0.13, UYLUK), lambert(PANTOLON), n * 2), kat: 2 };
    this.#baldir = { mesh: kume('k:baldir', uzuvGeo(0.12, BALDIR), lambert(PANTOLON), n * 2), kat: 2 };
    const blobMat = new MeshBasicMaterial({ color: RENK.blob, transparent: true, opacity: 0.22, depthWrite: false });
    this.#blob = { mesh: kume('k:blob', blobGeo(), blobMat, n), kat: 1 };
    this.#kutu = { mesh: kume('k:tasinan-kutu', birimKutu(), lambert('#b98c5a'), n), kat: 1 };

    // Saç ve şapka varyantları: karakter başına tam biri; sayımlar hash'ten.
    const varyantlar = tanimlar.map((t) => karakterVaryanti(t.id));
    const sayac = new Array<number>(SAC_VARYANT_SAYISI + SAPKA_VARYANT_SAYISI).fill(0);
    varyantlar.forEach((vr, i) => {
      const mesh = tanimlar[i]?.gm === true ? 0 : vr.basUstu;
      this.#basUstuYeri.set(i, { mesh, i: sayac[mesh] ?? 0 });
      sayac[mesh] = (sayac[mesh] ?? 0) + 1;
    });
    for (let s = 0; s < sayac.length; s++) {
      const geo = s < SAC_VARYANT_SAYISI ? sacGeo(s, ay) : sapkaGeo(s - SAC_VARYANT_SAYISI, ay);
      const m = kume(`k:${s < SAC_VARYANT_SAYISI ? 'sac' : 'sapka'}:${s}`, geo, beyaz(), sayac[s] ?? 0);
      m.count = sayac[s] ?? 0;
      m.visible = m.count > 0;
      this.#basUstu.push({ mesh: m, kat: 1 });
    }
    this.#gmIndeks = tanimlar.findIndex((t) => t.gm);
    this.#gozluk = { mesh: kume('k:gozluk', gozlukGeo(), lambert(RENK.gozluk), 1), kat: 1 };
    this.#gozluk.mesh.visible = this.#gmIndeks >= 0;

    // Renkler bir kez yazılır.
    tanimlar.forEach((t, i) => {
      const vr = varyantlar[i];
      if (!vr) return;
      const gomlek = t.gm ? RENK.gmTakim : t.gomlek;
      this.#gomlek[i] = new Color(gomlek);
      this.#oran[i] = 0;
      this.#govde.mesh.setColorAt(i, renk.set(gomlek));
      this.#kol.mesh.setColorAt(i * 2, renk);
      this.#kol.mesh.setColorAt(i * 2 + 1, renk);
      this.#bas.mesh.setColorAt(i, renk.set(vr.ten));
      const yer = this.#basUstuYeri.get(i);
      const bu = yer ? this.#basUstu[yer.mesh] : undefined;
      if (yer && bu) bu.mesh.setColorAt(yer.i, renk.set(t.gm ? '#1a1a1c' : yer.mesh < SAC_VARYANT_SAYISI ? vr.sacRengi : '#3d5a80'));
    });
    for (const p of this.#tumu()) {
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
      this.grup.add(p.mesh);
    }
    for (let i = 0; i < n; i++) this.gizle(this.#idler[i] ?? '');
  }

  #tumu(): Parca[] {
    return [this.#govde, this.#bas, this.#kol, this.#uyluk, this.#baldir, this.#blob, this.#kutu, this.#gozluk, ...this.#basUstu];
  }

  get idler(): readonly string[] {
    return this.#idler;
  }

  /** Karakterin çizilmemesi: tüm parçaları sıfır ölçek. */
  gizle(id: string): void {
    const i = this.#indeks.get(id);
    if (i === undefined) return;
    tm.compose(sifir, q.identity(), sifir);
    this.#yaz(i, tm, tm, tm, tm, tm, tm, tm, tm, tm, tm, tm);
  }

  /** Karakteri `(x, z)` noktasına, `yon` bakışıyla, verilen pozda yerleştirir. Baş noktasını döner. */
  yerlestir(id: string, x: number, z: number, yon: number, p: PozParam, hedefBas?: Vector3): void {
    const i = this.#indeks.get(id);
    if (i === undefined) return;
    // Dikkat: compose argümanları aynı geçici vektörü paylaşmamalı.
    taban.compose(v.set(x, 0, z), q.setFromAxisAngle(YUKARI, yon), bir);
    const kalca = p.kalcaY;
    // Gövde: kalçada, öne eğik, nefesle boy ölçeği.
    const govdeQ = new Quaternion().setFromEuler(e.set(p.govdeEgim, 0, 0));
    const govde = new Matrix4().compose(v.set(0, kalca, 0), govdeQ, new Vector3(1, p.nefes, 1)).premultiply(taban);
    const omuz = (yan: number) => new Vector3(yan * OMUZ_ARALIK, OMUZ_Y * p.nefes, 0).applyQuaternion(govdeQ).add(new Vector3(0, kalca, 0));
    const kol = (yan: number, aci: number) => new Matrix4()
      .compose(omuz(yan), q2.copy(govdeQ).multiply(q.setFromEuler(e.set(-aci, 0, yan * 0.06))), bir).premultiply(taban);
    const boyun = new Vector3(0, BOYUN_Y * p.nefes + 0.12, 0).applyQuaternion(govdeQ).add(new Vector3(0, kalca, 0));
    const basQ = new Quaternion().copy(govdeQ).multiply(q.setFromEuler(e.set(p.basEgim, p.basDonus, 0, 'YXZ')));
    const bas = new Matrix4().compose(boyun, basQ, bir).premultiply(taban);
    const uyluk = (yan: number, aci: number) => new Matrix4()
      .compose(new Vector3(yan * KALCA_ARALIK, kalca, 0), q.setFromEuler(e.set(-aci, 0, 0)), bir).premultiply(taban);
    // Baldır: oturunca dikey, ayakta uyluğu izler (hafif diz kırımı).
    const baldir = (yan: number, aci: number) => {
      const diz = new Vector3(0, -UYLUK, 0).applyEuler(e.set(-aci, 0, 0)).add(new Vector3(yan * KALCA_ARALIK, kalca, 0));
      const baldirAci = p.oturuyor ? 0 : Math.min(0, aci) * 0.6;
      return new Matrix4().compose(diz, q.setFromEuler(e.set(-baldirAci, 0, 0)), bir).premultiply(taban);
    };
    const blob = new Matrix4().compose(new Vector3(0, 0.012, 0), q.identity(), bir).premultiply(taban);
    const kutu = p.kutu
      ? new Matrix4().compose(new Vector3(0, 0.38, 0.42).applyQuaternion(govdeQ).add(new Vector3(0, kalca, 0)), govdeQ, new Vector3(0.42, 0.3, 0.34)).premultiply(taban)
      : gm.compose(sifir, q.identity(), sifir);
    this.#yaz(i, govde, bas, kol(-1, p.kolSol), kol(1, p.kolSag), uyluk(-1, p.bacakSol), uyluk(1, p.bacakSag),
      baldir(-1, p.bacakSol), baldir(1, p.bacakSag), blob, kutu, bas);
    if (hedefBas) hedefBas.setFromMatrixPosition(bas).add(v.set(0, 0.42, 0));
  }

  #yaz(
    i: number, govde: Matrix4, bas: Matrix4, kolS: Matrix4, kolG: Matrix4, uylukS: Matrix4, uylukG: Matrix4,
    baldirS: Matrix4, baldirG: Matrix4, blob: Matrix4, kutu: Matrix4, basUstu: Matrix4,
  ): void {
    this.#govde.mesh.setMatrixAt(i, govde);
    this.#bas.mesh.setMatrixAt(i, bas);
    this.#kol.mesh.setMatrixAt(i * 2, kolS);
    this.#kol.mesh.setMatrixAt(i * 2 + 1, kolG);
    this.#uyluk.mesh.setMatrixAt(i * 2, uylukS);
    this.#uyluk.mesh.setMatrixAt(i * 2 + 1, uylukG);
    this.#baldir.mesh.setMatrixAt(i * 2, baldirS);
    this.#baldir.mesh.setMatrixAt(i * 2 + 1, baldirG);
    this.#blob.mesh.setMatrixAt(i, blob);
    this.#kutu.mesh.setMatrixAt(i, kutu);
    const yer = this.#basUstuYeri.get(i);
    const bu = yer ? this.#basUstu[yer.mesh] : undefined;
    if (yer && bu) bu.mesh.setMatrixAt(yer.i, basUstu);
    if (i === this.#gmIndeks) this.#gozluk.mesh.setMatrixAt(0, basUstu);
  }

  /** Gömlek ve kolları parıltı rengine `oran` (0–1) kadar yaklaştırır; aynı oran yeniden yazılmaz. */
  parla(id: string, oran: number): void {
    const i = this.#indeks.get(id);
    const taban = i === undefined ? undefined : this.#gomlek[i];
    if (i === undefined || taban === undefined) return;
    const yeni = Math.round(Math.min(1, Math.max(0, oran)) * 50) / 50;
    if (this.#oran[i] === yeni) return;
    this.#oran[i] = yeni;
    renk.copy(taban).lerp(parilti, yeni);
    this.#govde.mesh.setColorAt(i, renk);
    this.#kol.mesh.setColorAt(i * 2, renk);
    this.#kol.mesh.setColorAt(i * 2 + 1, renk);
    this.#renkKirli = true;
  }

  /** Kare sonunda değişen matrisleri (ve parıltı renklerini) GPU'ya bildirir. */
  bitir(): void {
    for (const p of this.#tumu()) p.mesh.instanceMatrix.needsUpdate = true;
    if (!this.#renkKirli) return;
    this.#renkKirli = false;
    for (const p of [this.#govde, this.#kol]) if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
  }
}

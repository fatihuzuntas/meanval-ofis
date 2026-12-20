// Ortak instancing yardımcıları: tür başına tek InstancedMesh (plan §12.3-§12.4, §12.9).
import { Color, Euler, InstancedMesh, Matrix4, Object3D, Quaternion, Vector3 } from 'three';
import type { BufferGeometry, Material } from 'three';

export interface Ornek {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx?: number;
  readonly sy?: number;
  readonly sz?: number;
  /** y ekseni etrafında dönüş (0 = +z'ye bakar). */
  readonly ry?: number;
  /** x ekseni etrafında eğim. */
  readonly rx?: number;
  readonly renk?: string | number;
}

export interface KumeSecenegi {
  readonly golgeVer?: boolean;
  readonly golgeAl?: boolean;
  /** Örnek başına renk (`instanceColor`). */
  readonly renkli?: boolean;
  /** Sonradan doldurulacak boş kapasite (örnek sayısından büyükse). */
  readonly kapasite?: number | undefined;
}

const m = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const p = new Vector3();
const s = new Vector3();
const c = new Color();

export function ornekMatrisi(o: Ornek, hedef: Matrix4 = m): Matrix4 {
  e.set(o.rx ?? 0, o.ry ?? 0, 0, 'YXZ');
  q.setFromEuler(e);
  p.set(o.x, o.y, o.z);
  s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  return hedef.compose(p, q, s);
}

/** Örnek listesinden tek çizim çağrılık küme. Boş küme çizilmez (visible = false). */
export function kumeKur(ad: string, geo: BufferGeometry, mat: Material, ornekler: readonly Ornek[], sec: KumeSecenegi = {}): InstancedMesh {
  const kapasite = Math.max(1, sec.kapasite ?? ornekler.length);
  const mesh = new InstancedMesh(geo, mat, kapasite);
  mesh.name = ad;
  mesh.castShadow = sec.golgeVer === true;
  mesh.receiveShadow = sec.golgeAl === true;
  ornekler.forEach((o, i) => {
    mesh.setMatrixAt(i, ornekMatrisi(o));
    if (sec.renkli === true) mesh.setColorAt(i, c.set(o.renk ?? 0xffffff));
  });
  if (sec.renkli === true && ornekler.length === 0) mesh.setColorAt(0, c.set(0xffffff));
  mesh.count = ornekler.length;
  mesh.visible = ornekler.length > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Var olan kümeye yeni örnek listesini yazar (yerleşim geçişi, plan §12.2: kare başına yalnız matris).
 * `renk` false ise örnek renklerine dokunulmaz (ekran/LED durumu korunur). Kapasite yetmezse false.
 */
export function kumeYaz(mesh: InstancedMesh, ornekler: readonly Ornek[], renk = false): boolean {
  if (ornekler.length > mesh.instanceMatrix.count) return false;
  ornekler.forEach((o, i) => {
    mesh.setMatrixAt(i, ornekMatrisi(o));
    if (renk && mesh.instanceColor) mesh.setColorAt(i, c.set(o.renk ?? 0xffffff));
  });
  mesh.count = ornekler.length;
  mesh.visible = ornekler.length > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (renk && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.boundingSphere = null;
  return true;
}

/** Tek örneğin rengini değiştirir (ekran, LED). */
export function ornekRengi(mesh: InstancedMesh, i: number, renk: number | string): void {
  if (i < 0 || i >= mesh.count) return;
  mesh.setColorAt(i, c.set(renk));
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** Sahne ağacındaki geometri ve malzemeleri bırakır (paylaşılanlar bir kez). */
export function birak(kok: Object3D): void {
  const bitti = new Set<unknown>();
  kok.traverse((n) => {
    const nesne = n as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
    if (nesne.geometry && !bitti.has(nesne.geometry)) {
      bitti.add(nesne.geometry);
      nesne.geometry.dispose();
    }
    const mats = Array.isArray(nesne.material) ? nesne.material : nesne.material ? [nesne.material] : [];
    for (const mt of mats) {
      if (bitti.has(mt)) continue;
      bitti.add(mt);
      const harita = (mt as Material & { map?: { dispose(): void } | null }).map;
      harita?.dispose();
      mt.dispose();
    }
    if (n instanceof InstancedMesh) n.dispose();
  });
}

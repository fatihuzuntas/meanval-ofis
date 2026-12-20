// Başsız ölçüm (plan §12.9): sahne ağacından çizim çağrısı ve üçgen sayısının üst sınırı.
// `renderer.info` ile aynı sayım kuralı (görünür mesh × malzeme; örnekli mesh'te üçgen × örnek),
// görüş konisi kırpması olmadan: gerçek karedeki değer bundan büyük olamaz.
import { InstancedMesh, Mesh } from 'three';
import type { Object3D } from 'three';

export interface SahneOlcusu {
  readonly cizim: number;
  readonly ucgen: number;
  /** Ad → çizim katkısı (bütçe kırılımı için). */
  readonly kirilim: ReadonlyMap<string, number>;
}

function gorunurMu(n: Object3D): boolean {
  for (let p: Object3D | null = n; p !== null; p = p.parent) if (!p.visible) return false;
  return true;
}

export function sahneOlc(kok: Object3D): SahneOlcusu {
  let cizim = 0;
  let ucgen = 0;
  const kirilim = new Map<string, number>();
  kok.traverse((n) => {
    if (!(n instanceof Mesh) || !gorunurMu(n)) return;
    const ornek = n instanceof InstancedMesh ? n.count : 1;
    if (ornek <= 0) return;
    const geo = n.geometry;
    const tepe = geo.index ? geo.index.count : (geo.getAttribute('position')?.count ?? 0);
    const malzeme = Array.isArray(n.material) ? n.material.length : 1;
    cizim += malzeme;
    ucgen += Math.floor(tepe / 3) * ornek;
    kirilim.set(n.name || n.type, (kirilim.get(n.name || n.type) ?? 0) + malzeme);
  });
  return { cizim, ucgen, kirilim };
}

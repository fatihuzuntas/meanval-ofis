// Amblem yöneticisi (22 Kas 2026): prestijli odaların plakalarına kurum amblemi dokusu takar. Dokular zaman uyumsuz
// üretilir; güncel plakaların kullandığı dokular yeniden kurulumlar arasında önbellekte kalır, kullanılmayanlar
// bırakılır. Anahtar başına tek InstancedMesh (en çok AMBLEM_UST çizim). Kayıt modunda doku istenmez, süren istek iptal
// edilir, varsa dokular hemen bırakılır, plaka nötr kalır (dom/amblem.ts korumasına ek ikinci koruma).
import { Group, InstancedMesh, MeshLambertMaterial, PlaneGeometry } from 'three';
import type { Texture } from 'three';
import type { Yerlesim } from '@ofis/yerlesim';
import { PLAKA_OLCU, PLAKA_Y, amblemAnahtarlari, amblemPlakalari } from './mantik/amblem.js';
import type { AmblemPlakasi } from './mantik/amblem.js';
import { ornekMatrisi } from './kur/kume.js';

/** `sinyal` iptal edilince üretici kalan anahtarları çözmez (kayıt moduna geçiş, bırakma). */
export type AmblemDokusuUretici = (
  anahtarlar: readonly string[], kayitModu: boolean, sinyal?: AbortSignal,
) => Promise<ReadonlyMap<string, Texture>>;

export interface AmblemSecenekleri {
  /** Amblem dokuları (dom/amblem.ts `amblemDokulariUret`); başsız testte verilmezse plakalar nötr kalır. */
  readonly amblemDokulari?: AmblemDokusuUretici;
  /** Geç gelen doku için bir kare ister (R3F `invalidate`). */
  readonly cizimIste?: () => void;
}

export class AmblemYoneticisi {
  /** Amblem yüzleri; ofis kökünden ayrı tutulur ki yeniden kurulumda önbellekteki dokular bırakılmasın. */
  readonly grup = new Group();
  readonly #uret: AmblemDokusuUretici | undefined;
  readonly #cizimIste: (() => void) | undefined;
  readonly #dokular = new Map<string, Texture>();
  readonly #bekleyen = new Set<string>();
  readonly #geo = new PlaneGeometry(PLAKA_OLCU, PLAKA_OLCU);
  #plakalar: readonly AmblemPlakasi[] = [];
  #kayitModu = true;
  /** Kayıt moduna geçiş ve bırakma nesli artırır: eski istekten gelen doku kullanılmadan bırakılır. */
  #nesil = 0;
  /** Süren isteklerin ortak iptali; nesil değişince iptal edilip yenilenir. */
  #iptal = new AbortController();

  constructor(s: AmblemSecenekleri) {
    this.#uret = s.amblemDokulari;
    this.#cizimIste = s.cizimIste;
    this.grup.name = 'amblemler';
  }

  /** Yeni yerleşim ya da kayıt modu: plakalar yeniden hesaplanır, eksik dokular istenir. */
  guncelle(y: Yerlesim, kayitModu: boolean): void {
    this.#kayitModu = kayitModu;
    this.#plakalar = amblemPlakalari(y);
    if (kayitModu) this.#dokulariBirak();
    const gerekli = amblemAnahtarlari(this.#plakalar, kayitModu);
    // Güncel plakaların kullanmadığı dokular önbellekte tutulmaz.
    for (const [a, t] of this.#dokular) {
      if (gerekli.includes(a)) continue;
      t.dispose();
      this.#dokular.delete(a);
    }
    const eksik = gerekli.filter((a) => !this.#dokular.has(a) && !this.#bekleyen.has(a));
    if (eksik.length > 0 && this.#uret) void this.#iste(eksik);
    this.#yuzleriKur();
  }

  /** Dokulu amblem sayısı (test ve ölçüm). */
  get dokuSayisi(): number {
    return this.#dokular.size;
  }

  async #iste(anahtarlar: readonly string[]): Promise<void> {
    const nesil = this.#nesil;
    for (const a of anahtarlar) this.#bekleyen.add(a);
    let gelen: ReadonlyMap<string, Texture> = new Map();
    try {
      gelen = (await this.#uret?.(anahtarlar, this.#kayitModu, this.#iptal.signal)) ?? gelen;
    } catch {
      // Üretilemeyen amblem nötr plaka olarak kalır.
    }
    if (nesil !== this.#nesil || this.#kayitModu) {
      for (const t of gelen.values()) t.dispose();
      return;
    }
    for (const a of anahtarlar) this.#bekleyen.delete(a);
    // Geç gelen sonuç yalnız hâlâ gerekiyorsa önbelleğe girer.
    const gerekli = amblemAnahtarlari(this.#plakalar, this.#kayitModu);
    for (const [a, t] of gelen) {
      if (anahtarlar.includes(a) && gerekli.includes(a) && !this.#dokular.has(a)) this.#dokular.set(a, t);
      else t.dispose();
    }
    this.#yuzleriKur();
    this.#cizimIste?.();
  }

  /** Anahtar başına tek küme; dokusu olmayan plaka nötr kalır (yüz çizilmez). */
  #yuzleriKur(): void {
    this.#yuzleriBirak();
    for (const anahtar of amblemAnahtarlari(this.#plakalar, this.#kayitModu)) {
      const doku = this.#dokular.get(anahtar);
      if (!doku) continue;
      const l = this.#plakalar.filter((p) => p.anahtar === anahtar);
      const mesh = new InstancedMesh(this.#geo, new MeshLambertMaterial({ color: 0xffffff, map: doku }), l.length);
      mesh.name = 'amblem';
      l.forEach((p, i) => mesh.setMatrixAt(i, ornekMatrisi({ x: p.x, y: PLAKA_Y, z: p.z, ry: p.yon })));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.grup.add(mesh);
    }
  }

  /** Yüzleri söker; geometri paylaşılır, dokular önbellekte kalır (yalnız malzeme bırakılır). */
  #yuzleriBirak(): void {
    for (const n of [...this.grup.children]) {
      this.grup.remove(n);
      if (n instanceof InstancedMesh) {
        (n.material as MeshLambertMaterial).dispose();
        n.dispose();
      }
    }
  }

  #dokulariBirak(): void {
    this.#nesil++;
    this.#iptal.abort();
    this.#iptal = new AbortController();
    this.#bekleyen.clear();
    for (const t of this.#dokular.values()) t.dispose();
    this.#dokular.clear();
  }

  birak(): void {
    this.#yuzleriBirak();
    this.#dokulariBirak();
    this.#geo.dispose();
  }
}

// Bina kabuğu (plan §12.2-§12.3): zemin, pencereli dış duvar, cam bölmeler (tek InstancedMesh), siyah
// çerçeveler, kanat bantları (v4 §26.5), zemin dekoru ve pod zemin işareti. Yerleşim geçişinde aynı
// kümeler yeniden kurulmadan güncellenir (`yapiGuncelle`).
import { DoubleSide, Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial } from 'three';
import type { Texture } from 'three';
import type { Dikdortgen, Yerlesim } from '@ofis/yerlesim';
import { RENK } from '../mantik/sabitler.js';
import { birimKutu, yatayDuzlem } from './geometri.js';
import { kumeKur, kumeYaz } from './kume.js';
import type { Ornek } from './kume.js';
import { yapiOrnekleri } from './yapiOrnek.js';
import type { YapiOrnekleri } from './yapiOrnek.js';

export { duvarParcalari } from './yapiOrnek.js';

export interface Dokular {
  readonly parke?: Texture | null;
  readonly hali?: Texture | null;
  /** Pod zemin işareti ("YENİ İŞ"). */
  readonly gecici?: Texture | null;
  /** Ofis tabelası yüzü (kayıt modunda adsız). */
  readonly tabela?: Texture | null;
  /** GM duvarındaki isim tabelası; kayıt modunda null, mesh hiç kurulmaz. */
  readonly isim?: Texture | null;
}

/** Geçişte örnek sayısı biraz oynayabilir (çerçeve adedi boya bağlı): pay bırakılır. */
export function kapasitePayi(n: number): number {
  return Math.ceil(n * 1.25) + 16;
}

const KUMELER: ReadonlyArray<keyof YapiOrnekleri> = ['duvar', 'cam', 'cerceve', 'bant', 'dekor', 'podZemin'];
const RENKLI: ReadonlySet<keyof YapiOrnekleri> = new Set(['cerceve', 'bant', 'dekor']);
const AD: Readonly<Record<keyof YapiOrnekleri, string>> = {
  duvar: 'duvar', cam: 'cam', cerceve: 'cerceve', bant: 'kanat-bandi', dekor: 'zemin-dekor', podZemin: 'pod-zemin',
};

function zemin(ad: string, s: Dikdortgen, renk: string, y: number, harita: Texture | null | undefined): Mesh {
  const mat = new MeshLambertMaterial({ color: harita ? 0xffffff : renk, map: harita ?? null });
  const mesh = new Mesh(yatayDuzlem(), mat);
  mesh.name = ad;
  mesh.receiveShadow = true;
  zeminYerlestir(mesh, s, y);
  return mesh;
}

function zeminYerlestir(mesh: Mesh, s: Dikdortgen, y: number): void {
  mesh.scale.set(Math.max(0.01, s.x1 - s.x0), 1, Math.max(0.01, s.z1 - s.z0));
  mesh.position.set((s.x0 + s.x1) / 2, y, (s.z0 + s.z1) / 2);
  const harita = (mesh.material as MeshLambertMaterial).map;
  if (harita) harita.repeat.set((s.x1 - s.x0) / 4, (s.z1 - s.z0) / 4);
}

const DIS_PAY = 30;
/** Parke yalnız kanat alanını kaplar; ortak alan halısıyla üst üste binmez (z-fighting yok). */
const kanatZemini = (ana: Dikdortgen, yan: Dikdortgen): Dikdortgen => ({ ...ana, x1: Math.max(ana.x0, yan.x0) });
const disSinir = (k: Dikdortgen): Dikdortgen => ({ x0: k.x0 - DIS_PAY, z0: k.z0 - DIS_PAY, x1: k.x1 + DIS_PAY, z1: k.z1 + DIS_PAY });

export function yapiKur(y: Yerlesim, dokular: Dokular = {}, podOlcek?: ReadonlyMap<string, number>, payli = false): Group {
  const grup = new Group();
  grup.name = 'yapi';
  const { ana, yan } = y.sinirlar;
  grup.add(
    zemin('zemin:dis', disSinir(ana), RENK.disZemin, -0.02, null),
    zemin('zemin:ana', kanatZemini(ana, yan), RENK.parke, 0, dokular.parke),
    zemin('zemin:yan', yan, RENK.hali, 0, dokular.hali),
  );
  const o = yapiOrnekleri(y, podOlcek);
  const kap = (l: readonly Ornek[]): number | undefined => (payli ? kapasitePayi(l.length) : undefined);
  const kutu = birimKutu();
  const duz = yatayDuzlem();
  const camMat = new MeshBasicMaterial({ color: RENK.cam, transparent: true, opacity: 0.18, depthWrite: false, side: DoubleSide });
  const beyaz = (): MeshLambertMaterial => new MeshLambertMaterial({ color: 0xffffff });
  const podZeminMat = new MeshBasicMaterial({
    color: dokular.gecici ? 0xffffff : RENK.podCerceve, map: dokular.gecici ?? null, transparent: true, opacity: 0.85, depthWrite: false,
  });
  const cam = kumeKur(AD.cam, kutu, camMat, o.cam, { kapasite: kap(o.cam) });
  cam.renderOrder = 2;
  grup.add(
    kumeKur(AD.duvar, kutu, new MeshLambertMaterial({ color: RENK.duvar }), o.duvar, { golgeVer: true, golgeAl: true, kapasite: kap(o.duvar) }),
    cam,
    kumeKur(AD.cerceve, kutu, beyaz(), o.cerceve, { renkli: true, golgeVer: true, kapasite: kap(o.cerceve) }),
    kumeKur(AD.bant, duz, beyaz(), o.bant, { renkli: true, golgeAl: true, kapasite: kap(o.bant) }),
    kumeKur(AD.dekor, duz, beyaz(), o.dekor, { renkli: true, golgeAl: true, kapasite: kap(o.dekor) }),
    kumeKur(AD.podZemin, duz, podZeminMat, o.podZemin, { kapasite: kap(o.podZemin) }),
  );
  return grup;
}

/** Geçiş karesi: kümelere ara yerleşimin örneklerini yazar. Kapasite yetmezse false (çağıran yeniden kurar). */
export function yapiGuncelle(grup: Group, y: Yerlesim, podOlcek?: ReadonlyMap<string, number>): boolean {
  const { ana, yan } = y.sinirlar;
  const z = (ad: string): Mesh | undefined => {
    const n = grup.getObjectByName(ad);
    return n instanceof Mesh ? n : undefined;
  };
  const dis = z('zemin:dis');
  const anaZ = z('zemin:ana');
  const yanZ = z('zemin:yan');
  if (dis) zeminYerlestir(dis, disSinir(ana), -0.02);
  if (anaZ) zeminYerlestir(anaZ, kanatZemini(ana, yan), 0);
  if (yanZ) zeminYerlestir(yanZ, yan, 0);
  const o = yapiOrnekleri(y, podOlcek);
  let tamam = true;
  for (const k of KUMELER) {
    const mesh = grup.getObjectByName(AD[k]);
    if (mesh instanceof InstancedMesh) tamam = kumeYaz(mesh, o[k], RENKLI.has(k)) && tamam;
  }
  return tamam;
}

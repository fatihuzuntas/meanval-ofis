// Mobilya ve dekor (plan §12.2-§12.3): her tür tek InstancedMesh; ekranlar, LED'ler ve lambalar örnek rengiyle.
// Yerleşim geçişinde kümeler yeniden kurulmaz, `mobilyaGuncelle` matrisleri yazar.
import { CylinderGeometry, Group, MeshBasicMaterial, MeshLambertMaterial } from 'three';
import type { InstancedMesh } from 'three';
import type { Yerlesim } from '@ofis/yerlesim';
import { RENK } from '../mantik/sabitler.js';
import {
  birimKutu, kanepeGeo, koltukGeo, laptopEkranGeo, laptopGeo, monitorEkranGeo, monitorGeo, saksiGeo, yaprakGeo,
} from './geometri.js';
import { kumeKur, kumeYaz } from './kume.js';
import type { Ornek } from './kume.js';
import { mobilyaOrnekleri } from './mobilyaOrnek.js';
import type { MobilyaOrnekleri, Nokta3 } from './mobilyaOrnek.js';

export type { Nokta3 } from './mobilyaOrnek.js';

export interface Mobilya {
  readonly grup: Group;
  readonly laptopEkran: InstancedMesh;
  /** Yer kimliği → laptop ekranı örneği. */
  readonly laptopIndeksi: ReadonlyMap<string, number>;
  readonly monitor: InstancedMesh;
  readonly monitorEkran: InstancedMesh;
  /** Proje → ikinci monitör örneği (yalnız uygulama çalışınca görünür). */
  readonly monitorIndeksi: ReadonlyMap<string, number>;
  monitorOrnekleri: readonly Ornek[];
  readonly led: InstancedMesh;
  /** Arşiv projesi → kutu LED'i. */
  readonly ledIndeksi: ReadonlyMap<string, number>;
  /** Proje → uygulama hapının bağlanacağı nokta (monitör ya da kutu). */
  readonly uygulamaNoktasi: ReadonlyMap<string, Nokta3>;
  readonly lamba: InstancedMesh;
  readonly isikNoktalari: readonly Nokta3[];
}

/** Monitörler uygulama çalışana dek gizli (ölçek 0). */
const gizli = (o: Ornek): Ornek => ({ ...o, sx: 0, sy: 0, sz: 0 });

/** Ad → (örnek listesi seçici, renk yazılsın mı). Ekran/LED/lamba renkleri durumdan gelir, geçişte korunur. */
const KUMELER: ReadonlyArray<readonly [string, (o: MobilyaOrnekleri) => readonly Ornek[], boolean]> = [
  ['mobilya-kutu', (o) => o.kutular, true],
  ['koltuk', (o) => o.koltuklar, false],
  ['kanepe', (o) => o.kanepeler, false],
  ['laptop', (o) => o.laptoplar, false],
  ['laptop-ekran', (o) => o.laptopEkranlari, false],
  ['dosya-kutusu', (o) => o.dosyaKutulari, true],
  ['led', (o) => o.ledler, false],
  ['saksi', (o) => o.bitkiler, false],
  ['yaprak', (o) => o.bitkiler, false],
  ['lamba', (o) => o.lambalar, false],
];

function lambaGeo(): CylinderGeometry {
  const g = new CylinderGeometry(0.1, 0.2, 0.22, 10, 1, true);
  g.translate(0, 0.11, 0);
  return g;
}

export function mobilyaKur(y: Yerlesim, payli = false): Mobilya {
  const grup = new Group();
  grup.name = 'mobilya';
  const o = mobilyaOrnekleri(y);
  const kap = (l: readonly Ornek[]): number | undefined => (payli ? Math.ceil(l.length * 1.25) + 8 : undefined);
  const ekranMat = new MeshBasicMaterial({ color: 0xffffff });
  const monitorEkranlari = o.monitorler.map((m) => ({ ...m, renk: 0x101216 }));
  const monitor = kumeKur('monitor', monitorGeo(), new MeshLambertMaterial({ color: RENK.monitor }), o.monitorler.map(gizli), { golgeVer: true });
  const monitorEkran = kumeKur('monitor-ekran', monitorEkranGeo(), ekranMat, monitorEkranlari.map(gizli), { renkli: true });
  const laptopEkran = kumeKur('laptop-ekran', laptopEkranGeo(), ekranMat, o.laptopEkranlari, { renkli: true, kapasite: kap(o.laptopEkranlari) });
  const led = kumeKur('led', birimKutu(), new MeshBasicMaterial({ color: 0xffffff }), o.ledler, { renkli: true, kapasite: kap(o.ledler) });
  const lamba = kumeKur('lamba', lambaGeo(), new MeshBasicMaterial({ color: 0xffffff }), o.lambalar, { renkli: true, kapasite: kap(o.lambalar) });
  grup.add(
    kumeKur('mobilya-kutu', birimKutu(), new MeshLambertMaterial({ color: 0xffffff }), o.kutular, { renkli: true, golgeVer: true, golgeAl: true, kapasite: kap(o.kutular) }),
    kumeKur('koltuk', koltukGeo(), new MeshLambertMaterial({ color: RENK.koltuk }), o.koltuklar, { golgeVer: true, kapasite: kap(o.koltuklar) }),
    kumeKur('kanepe', kanepeGeo(), new MeshLambertMaterial({ color: RENK.kanepe }), o.kanepeler, { golgeVer: true, golgeAl: true, kapasite: kap(o.kanepeler) }),
    kumeKur('laptop', laptopGeo(), new MeshLambertMaterial({ color: RENK.laptop }), o.laptoplar, { golgeVer: true, kapasite: kap(o.laptoplar) }),
    laptopEkran, monitor, monitorEkran,
    kumeKur('dosya-kutusu', birimKutu(), new MeshLambertMaterial({ color: 0xffffff }), o.dosyaKutulari, { renkli: true, golgeVer: true, kapasite: kap(o.dosyaKutulari) }),
    led, lamba,
    kumeKur('saksi', saksiGeo(), new MeshLambertMaterial({ color: RENK.saksi }), o.bitkiler, { golgeVer: true, kapasite: kap(o.bitkiler) }),
    kumeKur('yaprak', yaprakGeo(), new MeshLambertMaterial({ color: RENK.yaprak, flatShading: true }), o.bitkiler, { golgeVer: true, kapasite: kap(o.bitkiler) }),
  );
  return {
    grup, laptopEkran, laptopIndeksi: o.laptopIndeksi, monitor, monitorEkran, monitorIndeksi: o.monitorIndeksi,
    monitorOrnekleri: o.monitorler, led, ledIndeksi: o.ledIndeksi, uygulamaNoktasi: o.uygulamaNoktasi, lamba, isikNoktalari: o.isikNoktalari,
  };
}

/**
 * Geçiş karesi: aynı (birleşik) yerleşim yapısının ara konumları yazılır; indeks haritaları değişmez.
 * Monitör konumları güncellenir, görünürlükleri çağıranın uygulama durumuna bırakılır. Kapasite yetmezse false.
 */
export function mobilyaGuncelle(m: Mobilya, y: Yerlesim): boolean {
  const o = mobilyaOrnekleri(y);
  let tamam = true;
  for (const [ad, sec, renk] of KUMELER) {
    const mesh = m.grup.getObjectByName(ad) as InstancedMesh | undefined;
    if (mesh) tamam = kumeYaz(mesh, sec(o), renk) && tamam;
  }
  m.monitorOrnekleri = o.monitorler;
  return tamam;
}

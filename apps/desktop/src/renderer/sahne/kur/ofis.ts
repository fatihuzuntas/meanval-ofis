// Yerleşimden tüm ofis nesneleri: yapı, mobilya, karakterler, ışık, ofis ve isim tabelası, ışık izi (plan §12.3).
import {
  BoxGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshLambertMaterial, PointLight,
} from 'three';
import type { Tabela, Yerlesim } from '@ofis/yerlesim';
import { ISIK, NOKTA_ISIK_SAYISI, isikNoktalariSec } from '../mantik/isik.js';
import { ISIM_TABELASI_OLCU, isimTabelasiYeri } from '../mantik/isimTabelasi.js';
import { patronYeri } from '../mantik/patron.js';
import type { IsikKipi } from '../mantik/isik.js';
import { guvenliRenk, kimlikHash } from '../mantik/renk.js';
import { CAM_YUKSEKLIK, DUVAR_KALINLIK, RENK } from '../mantik/sabitler.js';
import { KarakterKumesi } from './karakter.js';
import type { KarakterTanimi } from './karakter.js';
import { ornekRengi } from './kume.js';
import { mobilyaGuncelle, mobilyaKur } from './mobilya.js';
import { patronKur } from './patron.js';
import type { Mobilya } from './mobilya.js';
import { yapiGuncelle, yapiKur } from './yapi.js';
import type { Dokular } from './yapi.js';

/** Kurumsuz ortak odalar için ekip renkleri (gömlek). */
const EKIP_PALETI = ['#5b6ee1', '#e1a95b', '#4fb3c9', '#d96aa7', '#7cb860', '#c9814f'] as const;

export interface OfisNesneleri {
  readonly kok: Group;
  readonly yapi: Group;
  readonly mobilya: Mobilya;
  readonly karakterler: KarakterKumesi;
  readonly iz: Mesh;
  readonly gunes: DirectionalLight;
  readonly yarimKure: HemisphereLight;
  readonly noktalar: readonly PointLight[];
  /** Ofis tabelası (dokulu tek nesne). */
  readonly tabela: Mesh | null;
  /** Patron Odası duvarındaki isim tabelası; kayıt modunda (doku yok) kurulmaz. */
  readonly isimTabelasi: Mesh | null;
  /** Patron (ofisin sahibi): Patron Odası'nda, isim tabelasının altındaki ana masada; kayıt modunda da çizilir, adsız. */
  readonly patron: Mesh | null;
}

export function ekipRengi(y: Yerlesim, karakterId: string): string {
  const yer = y.yerler.find((r) => r.sahip === karakterId) ?? y.yerler.find((r) => r.projeId === karakterId);
  if (!yer) return RENK.kanatVarsayilan;
  const oda = y.odalar.find((o) => o.id === yer.bolge);
  const kanat = y.kanatlar.find((k) => k.id === yer.kanatId) ?? y.kanatlar.find((k) => k.kurumId === yer.kurumId);
  const renk = yer.renk ?? oda?.renk ?? kanat?.renk ?? null;
  return guvenliRenk(renk, EKIP_PALETI[kimlikHash(yer.bolge) % EKIP_PALETI.length] ?? RENK.kanatVarsayilan);
}

/** Ofis tabelası ölçüsü (m): en, boy, kalınlık. */
export const TABELA_OLCU = [1.5, 0.62, 0.06] as const;

/**
 * Tabela merkezi: girişte, batı omurgasında ilk satır koridorunun ekseninde, cam bölme yüksekliğinin üstünde asılı
 * (alt kenar camın 0,12 m üstü), batı duvarından içeride. Omurgada önünde ve arkasında oda camı yoktur: patron
 * odasının camına ya da koridora binmez, geçen karakter içinden geçmez. `x0` binanın batı duvarı.
 */
export function tabelaKonumu(t: Tabela, x0: number): readonly [number, number, number] {
  const [en, boy] = TABELA_OLCU;
  return [x0 + DUVAR_KALINLIK / 2 + 0.1 + en / 2, CAM_YUKSEKLIK + 0.12 + boy / 2, t.z];
}

function tabelaKur(y: Yerlesim, dokular: Dokular): Mesh | null {
  const t = y.tabelalar.find((r) => r.tur === 'ofis');
  if (!t) return null;
  const mat = new MeshLambertMaterial({ color: 0xffffff, map: dokular.tabela ?? null });
  if (!dokular.tabela) mat.color.set(RENK.tabela);
  const mesh = new Mesh(new BoxGeometry(...TABELA_OLCU), mat);
  mesh.name = 'tabela-ofis';
  mesh.position.set(...tabelaKonumu(t, y.sinirlar.ana.x0));
  mesh.castShadow = true;
  return mesh;
}

/**
 * İsim tabelası yalnız kayıt modu açıkça kapalıyken ve doku varsa kurulur (doku üretimindeki korumaya ek ikinci
 * koruma); metin ada, userData'ya ya da loga yazılmaz.
 */
function isimTabelasiKur(y: Yerlesim, dokular: Dokular, kayitModu: boolean): Mesh | null {
  const yer = isimTabelasiYeri(y);
  if (kayitModu || !dokular.isim || !yer) return null;
  const mesh = new Mesh(new BoxGeometry(...ISIM_TABELASI_OLCU), new MeshLambertMaterial({ color: 0xffffff, map: dokular.isim }));
  mesh.name = 'tabela-isim';
  mesh.position.set(yer.x, yer.y, yer.z);
  mesh.castShadow = false;
  return mesh;
}

/** Patron yalnız patron odası varsa kurulur; koltuk konumu yerleşimden (navGraph dışı, statik). */
function patronYerlestir(mesh: Mesh, y: Yerlesim): void {
  const p = patronYeri(y);
  if (!p) return;
  mesh.position.set(p.x, 0, p.z);
  mesh.rotation.set(0, p.yon, 0);
}

export interface OfisSecenekleri {
  readonly dokular?: Dokular;
  /** Geçiş kurulumunda kümelere örnek payı bırakılır. */
  readonly payli?: boolean;
  readonly podOlcek?: ReadonlyMap<string, number> | undefined;
  readonly isik?: IsikKipi;
  /** Kayıt modu; verilmezse açık sayılır (isim tabelası kurulmaz). */
  readonly kayitModu?: boolean;
}

export function ofisNesneleriKur(y: Yerlesim, karakterIdleri: readonly string[], gmId: string, s: OfisSecenekleri = {}): OfisNesneleri {
  const kok = new Group();
  kok.name = 'ofis';
  const dokular = s.dokular ?? {};
  const yapi = yapiKur(y, dokular, s.podOlcek, s.payli === true);
  const mobilya = mobilyaKur(y, s.payli === true);
  const tanimlar: KarakterTanimi[] = karakterIdleri.map((id) => ({ id, gomlek: ekipRengi(y, id), gm: id === gmId }));
  const karakterler = new KarakterKumesi(tanimlar);

  // Yarım küre ışığı + tek yönlü güneş; gölge haritası statik (autoUpdate kapalı, R3F tarafında).
  const yarimKure = new HemisphereLight(0xffffff, 0xffffff, 1);
  const gunes = new DirectionalLight(0xffffff, 1);
  gunes.castShadow = true;
  gunes.shadow.mapSize.set(2048, 2048);
  gunes.shadow.bias = -0.0006;
  gunes.shadow.normalBias = 0.03;
  // Akşam nokta ışıkları: gölgesiz, her zaman sahnede (yoğunluk 0) — kip değişiminde gölgelendirici yeniden derlenmez.
  const noktalar = isikNoktalariSec(mobilya.isikNoktalari).slice(0, NOKTA_ISIK_SAYISI).map((n) => {
    const l = new PointLight(0xffffff, 0, 9, 2);
    l.position.set(n.x, n.y, n.z);
    l.castShadow = false;
    return l;
  });
  const iz = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: RENK.isikIzi, transparent: true, opacity: 0, depthWrite: false }));
  iz.name = 'isik-izi';
  iz.visible = false;
  const tabela = tabelaKur(y, dokular);
  const isimTabelasi = isimTabelasiKur(y, dokular, s.kayitModu !== false);
  const patron = patronYeri(y) ? patronKur() : null;
  if (patron) patronYerlestir(patron, y);
  kok.add(yarimKure, gunes, gunes.target, yapi, mobilya.grup, karakterler.grup, iz, ...noktalar);
  if (tabela) kok.add(tabela);
  if (isimTabelasi) kok.add(isimTabelasi);
  if (patron) kok.add(patron);
  const n: OfisNesneleri = { kok, yapi, mobilya, karakterler, iz, gunes, yarimKure, noktalar, tabela, isimTabelasi, patron };
  gunesKadraji(n, y);
  isikUygula(n, s.isik ?? 'gunduz');
  return n;
}

/** Güneş gölge kamerası binanın sınır kutusuna oturur. */
function gunesKadraji(n: OfisNesneleri, y: Yerlesim): void {
  const k = y.sinirlar.ana;
  const cx = (k.x0 + k.x1) / 2;
  const cz = (k.z0 + k.z1) / 2;
  const r = 0.5 * Math.hypot(k.x1 - k.x0, k.z1 - k.z0) + 2;
  n.gunes.target.position.set(cx, 0, cz);
  const cam = n.gunes.shadow.camera;
  cam.left = -r;
  cam.right = r;
  cam.top = r;
  cam.bottom = -r;
  cam.near = 1;
  cam.far = r * 4;
  cam.updateProjectionMatrix();
  n.gunes.userData['merkez'] = [cx, cz, r];
}

/** Gündüz/akşam ışığı; lamba başlıkları akşam yanar. Gölge yeniden üretimini çağıran tetikler (bir kez). */
export function isikUygula(n: OfisNesneleri, kip: IsikKipi): void {
  const a = ISIK[kip];
  n.yarimKure.color.set(a.gok);
  n.yarimKure.groundColor.set(a.yer);
  n.yarimKure.intensity = a.yarimKure;
  n.gunes.color.set(a.gunesRenk);
  n.gunes.intensity = a.gunes;
  const m: unknown = n.gunes.userData['merkez'];
  const [cx, cz, r] = Array.isArray(m) ? (m as number[]) : [0, 0, 30];
  const [dx, dy, dz] = a.gunesYon;
  n.gunes.position.set((cx ?? 0) + dx * (r ?? 30), dy * (r ?? 30), (cz ?? 0) + dz * (r ?? 30));
  for (const l of n.noktalar) {
    l.intensity = a.noktaIsik;
    l.color.set(a.noktaRenk);
  }
  const lamba = n.mobilya.lamba;
  for (let i = 0; i < lamba.count; i++) ornekRengi(lamba, i, a.lambaRenk);
}

/** Geçiş karesi: yapı ve mobilya ara yerleşime yazılır. Kapasite yetmezse false. */
export function ofisGuncelle(n: OfisNesneleri, y: Yerlesim, podOlcek: ReadonlyMap<string, number>): boolean {
  const a = yapiGuncelle(n.yapi, y, podOlcek);
  const b = mobilyaGuncelle(n.mobilya, y);
  const t = y.tabelalar.find((r) => r.tur === 'ofis');
  if (t && n.tabela) n.tabela.position.set(...tabelaKonumu(t, y.sinirlar.ana.x0));
  const yer = isimTabelasiYeri(y);
  if (yer && n.isimTabelasi) n.isimTabelasi.position.set(yer.x, yer.y, yer.z);
  if (n.patron) patronYerlestir(n.patron, y);
  return a && b;
}

// Bina kabuğunun örnek listeleri (plan §12.2-§12.3, M8): pencereli kırık beyaz dış duvar, siyah çerçeveli cam,
// pod camı (yükseklik oranıyla, 0,8 sn kurulum), kanat bantları ve zemin dekoru. Saf: aynı girdi aynı liste.
import type { Dikdortgen, Yerlesim } from '@ofis/yerlesim';
import {
  CAM_KALINLIK, CAM_YUKSEKLIK, CERCEVE_KALINLIK, DIS_DUVAR_YUKSEKLIK, DUVAR_KALINLIK, PENCERE, RENK,
} from '../mantik/sabitler.js';
import { isimTabelasiYeri } from '../mantik/isimTabelasi.js';
import { guvenliRenk } from '../mantik/renk.js';
import type { Ornek } from './kume.js';
import { PIRINC_CERCEVE, YENI_IS_CERCEVE, odaHalilari, ozelCam, salonZemini, supurgelikler } from './yapiDekor.js';

interface Bosluk {
  readonly a: number;
  readonly b: number;
}

export interface YapiOrnekleri {
  readonly duvar: Ornek[];
  readonly cam: Ornek[];
  readonly cerceve: Ornek[];
  readonly bant: Ornek[];
  /** Zemin dekoru: salon halıları, loş arşiv, GM ofisi. */
  readonly dekor: Ornek[];
  /** Yalnız hazır (boş) podların zeminindeki "YENİ İŞ" yazıları. */
  readonly podZemin: Ornek[];
}

const CERCEVE_ADIM = 1.6;
/** Satır derinliği (koridor + iki oda) ve binanın kuzey duvarı: yerleşimle aynı ölçü. */
const SATIR_DERINLIK = 13.2;

/** Eksene hizalı duvar parçası, boşluklar (kapı/pencere) çıkarılarak kutu örneklerine bölünür. */
export function duvarParcalari(
  x0: number, z0: number, x1: number, z1: number, yukseklik: number, kalinlik: number, bosluklar: readonly Bosluk[] = [], tabanY = 0,
): Ornek[] {
  const yatay = z0 === z1;
  const bas = yatay ? Math.min(x0, x1) : Math.min(z0, z1);
  const son = yatay ? Math.max(x0, x1) : Math.max(z0, z1);
  const araliklar: Array<[number, number]> = [];
  let imlec = bas;
  for (const g of [...bosluklar].sort((a, b) => a.a - b.a)) {
    if (g.b <= imlec || g.a >= son) continue;
    if (g.a > imlec) araliklar.push([imlec, g.a]);
    imlec = Math.max(imlec, g.b);
  }
  if (imlec < son) araliklar.push([imlec, son]);
  const y = tabanY + yukseklik / 2;
  return araliklar
    .filter(([a, b]) => b - a > 0.05)
    .map(([a, b]) => (yatay
      ? { x: (a + b) / 2, y, z: z0, sx: b - a, sy: yukseklik, sz: kalinlik }
      : { x: x0, y, z: (a + b) / 2, sx: kalinlik, sy: yukseklik, sz: b - a }));
}

/** Cam parçalarına çerçeve: uçlarda ve aralıklarla dikme, üstte kayıt. */
export function cerceveler(cam: readonly Ornek[], renk: string): Ornek[] {
  const cikti: Ornek[] = [];
  for (const c of cam) {
    const boy = Math.max(c.sx ?? 0, c.sz ?? 0);
    if (boy <= 0.05) continue;
    const xYonlu = (c.sx ?? 0) >= (c.sz ?? 0);
    const h = c.sy ?? CAM_YUKSEKLIK;
    const adet = Math.max(1, Math.round(boy / CERCEVE_ADIM));
    for (let i = 0; i <= adet; i++) {
      const t = -boy / 2 + (boy * i) / adet;
      cikti.push({ x: c.x + (xYonlu ? t : 0), y: c.y, z: c.z + (xYonlu ? 0 : t), sx: CERCEVE_KALINLIK, sy: h, sz: CERCEVE_KALINLIK, renk });
    }
    cikti.push({
      x: c.x, y: c.y + h / 2, z: c.z, sx: xYonlu ? boy : CERCEVE_KALINLIK, sy: CERCEVE_KALINLIK, sz: xYonlu ? CERCEVE_KALINLIK : boy, renk,
    });
  }
  return cikti;
}

function camDuvar(x0: number, z0: number, x1: number, z1: number, bosluklar: readonly Bosluk[] = []): Ornek[] {
  return duvarParcalari(x0, z0, x1, z1, CAM_YUKSEKLIK, CAM_KALINLIK, bosluklar);
}

/** Pencere merkezleri: duvar boyunca 2,4 m aralık, uçlardan yarım aralık içeride. */
export function pencereMerkezleri(bas: number, son: number): number[] {
  const boy = son - bas;
  const adet = Math.floor(boy / PENCERE.aralik);
  if (adet <= 0) return [];
  const pay = (boy - adet * PENCERE.aralik) / 2 + PENCERE.aralik / 2;
  return Array.from({ length: adet }, (_, i) => bas + pay + i * PENCERE.aralik);
}

/** Kuzey cephesi pencereleri: isim tabelasının arkası dolu duvar kalır (kayıt modundan bağımsız). */
export function kuzeyPencereMerkezleri(y: Yerlesim): number[] {
  const { ana } = y.sinirlar;
  const yer = isimTabelasiYeri(y);
  const yari = PENCERE.genislik / 2;
  return pencereMerkezleri(ana.x0, ana.x1).filter((m) => !yer || m + yari <= yer.aralik.a || m - yari >= yer.aralik.b);
}

/**
 * Kuzey cephesi: tam boy kırık beyaz duvar, pencere boşlukları, cam ve siyah pencere çerçevesi (orta kayıtlı).
 * Güney cephesi (kameraya bakan): denizlik yüksekliğinde duvar, üstünde yalnız pencere camları ve ince
 * söveler; aralar açık kalır, içerisi görünür.
 */
function pencereliCephe(s: Dikdortgen, kuzey: boolean, cikti: YapiOrnekleri, merkezler: readonly number[]): void {
  const z = kuzey ? s.z0 : s.z1;
  const k = DUVAR_KALINLIK;
  const yari = PENCERE.genislik / 2;
  cikti.duvar.push(...duvarParcalari(s.x0, z, s.x1, z, PENCERE.alt, k));
  if (kuzey) {
    const pencereler = merkezler.map((m) => ({ a: m - yari, b: m + yari }));
    cikti.duvar.push(
      ...duvarParcalari(s.x0, z, s.x1, z, PENCERE.ust - PENCERE.alt, k, pencereler, PENCERE.alt),
      ...duvarParcalari(s.x0, z, s.x1, z, PENCERE.tamBoy - PENCERE.ust, k, [], PENCERE.ust),
    );
  }
  const camH = PENCERE.ust - PENCERE.alt;
  const camY = PENCERE.alt + camH / 2;
  const renk = RENK.cerceve;
  const ince = CERCEVE_KALINLIK;
  for (const m of merkezler) {
    cikti.cam.push({ x: m, y: camY, z, sx: PENCERE.genislik, sy: camH, sz: CAM_KALINLIK });
    // Pencere çerçevesi: iki söve (kuzeyde orta kayıt da), denizlik ve üst kasa.
    for (const dx of kuzey ? [-yari, 0, yari] : [-yari, yari]) cikti.cerceve.push({ x: m + dx, y: camY, z, sx: ince, sy: camH, sz: ince * 1.4, renk });
    for (const y of [PENCERE.alt, PENCERE.ust]) cikti.cerceve.push({ x: m, y, z, sx: PENCERE.genislik + ince, sy: ince, sz: ince * 1.6, renk });
  }
}

/** "YENİ İŞ" yazısının en-boy oranı (doku 256×72) ve camdan iç pay (m). */
const YAZI_ORAN = 72 / 256;
const YAZI_PAY = 0.25;

/** Hazır podun zemin yazısı: güney camın önünde, pod ve bölge sınırının içinde; sığmazsa yok. */
export function zeminYazisi(pod: Dikdortgen, bolge: Dikdortgen | undefined): Ornek | null {
  const s = bolge
    ? { x0: Math.max(pod.x0, bolge.x0), z0: Math.max(pod.z0, bolge.z0), x1: Math.min(pod.x1, bolge.x1), z1: Math.min(pod.z1, bolge.z1) }
    : pod;
  const sx = Math.min(1.8, s.x1 - s.x0 - 2 * YAZI_PAY);
  const sz = sx * YAZI_ORAN;
  if (sx < 0.6 || s.z1 - s.z0 < sz + 2 * YAZI_PAY) return null;
  return { x: (s.x0 + s.x1) / 2, y: 0.006, z: s.z1 - YAZI_PAY - sz / 2, sx, sy: 1, sz };
}

/** Pod duvar yüksekliği oranı: dikey ölçü ve merkez yüksekliği birlikte ölçeklenir (zeminden yükselir). */
function yukselt(o: Ornek, f: number): Ornek {
  return { ...o, y: o.y * f, sy: (o.sy ?? 1) * f };
}

export function yapiOrnekleri(y: Yerlesim, podOlcek: ReadonlyMap<string, number> = new Map()): YapiOrnekleri {
  const cikti: YapiOrnekleri = { duvar: [], cam: [], cerceve: [], bant: [], dekor: [], podZemin: [] };
  const { ana, yan } = y.sinirlar;
  // Tek bina: dört dış duvar, geçit yok (kare düzen, 22 Kas 2026).
  pencereliCephe(ana, true, cikti, kuzeyPencereMerkezleri(y));
  pencereliCephe(ana, false, cikti, pencereMerkezleri(ana.x0, ana.x1));
  cikti.duvar.push(
    ...duvarParcalari(ana.x0, ana.z0, ana.x0, ana.z1, DIS_DUVAR_YUKSEKLIK, DUVAR_KALINLIK),
    ...duvarParcalari(ana.x1, ana.z0, ana.x1, ana.z1, DIS_DUVAR_YUKSEKLIK, DUVAR_KALINLIK),
  );

  // Cam bölmeler: oda başına koridor cephesi (kapı boşluklu) ve yan duvarlar (tekilleştirilmiş).
  // Patron/prestij odası camları pirinç çerçeveli ve koyu süpürgelikli (ilk sahiplenen oda belirler).
  const cam: Ornek[] = [];
  const ozel: Ornek[] = [];
  const goruldu = new Set<string>();
  const ekle = (anahtar: string, parca: Ornek[], pirinc: boolean): void => {
    if (goruldu.has(anahtar)) return;
    goruldu.add(anahtar);
    (pirinc ? ozel : cam).push(...parca);
  };
  for (const o of y.odalar) {
    const kapi = y.kapilar.find((k) => k.id === o.kapiId);
    const kenarZ = o.taraf === 'kuzey' ? o.sinir.z1 : o.sinir.z0;
    const bosluk = kapi ? [{ a: kapi.x - kapi.genislik / 2, b: kapi.x + kapi.genislik / 2 }] : [];
    ekle(`cephe:${o.id}`, camDuvar(o.sinir.x0, kenarZ, o.sinir.x1, kenarZ, bosluk), ozelCam(o));
    for (const x of [o.sinir.x0, o.sinir.x1]) {
      if (Math.abs(x - ana.x0) < 0.01 || Math.abs(x - ana.x1) < 0.01) continue;
      ekle(`yan:${x.toFixed(2)}:${o.sinir.z0.toFixed(2)}`, camDuvar(x, o.sinir.z0, x, o.sinir.z1), ozelCam(o));
    }
    if (o.gm) cikti.dekor.push({ x: (o.sinir.x0 + o.sinir.x1) / 2, y: 0.004, z: (o.sinir.z0 + o.sinir.z1) / 2, sx: o.sinir.x1 - o.sinir.x0 - 0.6, sy: 1, sz: o.sinir.z1 - o.sinir.z0 - 0.6, renk: RENK.gmHali });
  }
  cam.push(...satirCamlari(y));
  // Ortak alan bloğu: omurga cephesi (bölge kapıları boşluklu) ve bölgeler arası cam.
  const bolgeler = y.yanBina.bolgeler;
  const icX0 = bolgeler[0]?.sinir.x0 ?? yan.x0;
  const kapiBosluklari = y.kapilar.filter((k) => k.eksen === 'z').map((k) => ({ a: k.z - k.genislik / 2, b: k.z + k.genislik / 2 }));
  cam.push(...camDuvar(icX0, yan.z0, icX0, yan.z1, kapiBosluklari));
  for (const b of bolgeler.slice(1)) cam.push(...camDuvar(b.sinir.x0, b.sinir.z0, b.sinir.x1, b.sinir.z0));
  cikti.cam.push(...cam, ...ozel);
  cikti.cerceve.push(...cerceveler(cam, RENK.cerceve), ...cerceveler(ozel, PIRINC_CERCEVE), ...supurgelikler(ozel));
  cikti.dekor.push(...odaHalilari(y), ...salonZemini(y));

  // Loş arşiv zemini ve salon halıları.
  const arsiv = bolgeler.find((b) => b.id === 'arsiv');
  if (arsiv) {
    const s = arsiv.sinir;
    cikti.dekor.push({ x: (s.x0 + s.x1) / 2, y: 0.002, z: (s.z0 + s.z1) / 2, sx: s.x1 - s.x0, sy: 1, sz: s.z1 - s.z0, renk: RENK.arsivZemin });
  }
  for (const g of y.yanBina.kanepeGruplari) {
    const s = g.sinir;
    cikti.dekor.push({ x: (s.x0 + s.x1) / 2, y: 0.004, z: (s.z0 + s.z1) / 2 + 0.1, sx: s.x1 - s.x0 - 0.2, sy: 1, sz: s.z1 - s.z0 - 0.2, renk: RENK.salonHali });
  }

  // Podlar: kurum renkli çerçeveli hafif cam; omurgaya bakan yüz açık; duvarlar oranla yükselir.
  for (const pod of y.yanBina.podlar) {
    const s = pod.sinir;
    const f = podOlcek.get(pod.id) ?? 1;
    const parca = [...camDuvar(s.x0, s.z0, s.x1, s.z0), ...camDuvar(s.x0, s.z1, s.x1, s.z1), ...camDuvar(s.x1, s.z0, s.x1, s.z1)];
    cikti.cam.push(...parca.map((o) => yukselt(o, f)));
    cikti.cerceve.push(...cerceveler(parca, guvenliRenk(pod.renk, RENK.podCerceve)).map((o) => yukselt(o, f)));
  }
  // Yeni İş'in hazır (boş) podları: aynı cam kabuk, yeşil çerçeve; "YENİ İŞ" zemin yazısı yalnız bunlarda, pod içinde
  // ön (güney) camın önünde, Yeni İş bölgesinin ve pod camının içinde kalır.
  const gecici = bolgeler.find((b) => b.id === 'gecici');
  for (const pod of y.yanBina.hazirPodlar) {
    const s = pod.sinir;
    const parca = [...camDuvar(s.x0, s.z0, s.x1, s.z0), ...camDuvar(s.x0, s.z1, s.x1, s.z1), ...camDuvar(s.x1, s.z0, s.x1, s.z1)];
    cikti.cam.push(...parca);
    cikti.cerceve.push(...cerceveler(parca, YENI_IS_CERCEVE));
    const yazi = zeminYazisi(s, gecici?.sinir);
    if (yazi) cikti.podZemin.push(yazi);
  }

  // Kanat zemin bantları: kanadın cephesindeki koridor kenarında kurum renginde şerit (güney kanadı güney kenarda;
  // aynı satırdaki karşılıklı kanatların bantları üst üste binmez).
  for (const k of y.kanatlar) {
    cikti.bant.push({
      x: (k.sinir.x0 + k.sinir.x1) / 2, y: 0.006, z: k.koridorZ + (k.taraf === 'guney' ? 1.45 : -1.45), sx: Math.max(0.2, k.sinir.x1 - k.sinir.x0 - 0.2), sy: 1, sz: 0.24,
      renk: guvenliRenk(k.renk, RENK.kanatVarsayilan),
    });
  }
  return cikti;
}

/**
 * Satırlar arası cam: satır r'nin güney odaları ile r+1'in kuzey odaları aynı hattı paylaşır; hat iki satırdan
 * uzun olanın sonuna kadar uzanır ve batı omurgasını açık bırakır (kanatların başladığı x'ten başlar).
 * Satırların altında boş şerit kalırsa son satırın güney kenarına da cam.
 */
function satirCamlari(y: Yerlesim): Ornek[] {
  const { ana } = y.sinirlar;
  const sonlar: number[] = [];
  let bas = Infinity;
  for (const k of y.kanatlar) {
    sonlar[k.satir] = Math.max(sonlar[k.satir] ?? ana.x0, k.sinir.x1);
    bas = Math.min(bas, k.sinir.x0);
  }
  const cam: Ornek[] = [];
  for (let r = 1; r < sonlar.length; r++) {
    const z = ana.z0 + r * SATIR_DERINLIK;
    cam.push(...camDuvar(bas, z, Math.max(sonlar[r - 1] ?? bas, sonlar[r] ?? bas), z));
  }
  const alt = ana.z0 + sonlar.length * SATIR_DERINLIK;
  const son = sonlar.at(-1);
  if (son !== undefined && ana.z1 - alt > 0.05) cam.push(...camDuvar(ana.x0, alt, son, alt));
  return cam;
}

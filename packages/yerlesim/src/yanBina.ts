// Ortak alan bloğu (eski yan bina), ana binanın içinde doğu kenarda: Yeni İş / Geçici Ofis (kuzey), Bekleme
// Salonu (orta), Arşiv / Depo (güney) (plan §12.2, §22.4; kare düzen 22 Kas 2026).
import type { Cozum, YanProje } from './cozum.js';
import { ortakAlanId } from './kimlikler.js';
import { podYollari } from './podYolu.js';
import {
  BOLGE_HUCRE, GrafKurucu, KANEPE_GRUP_KOLTUK, KAPI_GENISLIK, KARTLIK_KAPASITE, OMURGA_GENISLIK, POD_DERINLIK,
  POD_GENISLIK, RAF_KAPASITE, RAF_KAT_KUTU, YENI_IS_MIN_MASA, dikdortgen, yuvarla,
} from './sabitler.js';
import { DEKOR_HUCRE_DERINLIK, bosHucreDekorlari, salonDekorlari } from './salonDekor.js';
import type {
  Depolama, Dikdortgen, HazirPod, KanepeGrubu, Kapi, Pod, YanBina, YanBolge, YanBolgeId, Yer,
} from './tipler.js';

const PAY = 0.5;
const POD_ARA = 0.4;
const GRUP_GENISLIK = 3.6;
const GRUP_DERINLIK = 3.0;
const GRUP_ARA = 0.6;
const UNITE_GENISLIK = 2.0;
const KARTLIK_SATIR = 0.8;
const RAF_SATIR = 1.6;
const ARSIV_GIRIS = 1.4;

export interface YanBinaSonucu {
  readonly yanBina: YanBina;
  readonly yerler: Yer[];
  readonly kapilar: Kapi[];
  readonly sinir: Dikdortgen;
  /** Satır başına omurga giriş düğümü (satır koridorunun doğu ucuna bağlanır). */
  readonly girisler: string[];
}

export interface BolgeOlcusu {
  readonly dG: number;
  readonly dS: number;
  /** Salon içeriğinin (kanepe satırları + kartlık) gerçek derinliği; dS en az 6 m'ye yuvarlanmış hâlidir. */
  readonly dSIcerik: number;
  readonly dA: number;
  readonly toplam: number;
}

const satirSayisi = (adet: number, sutun: number): number => Math.max(1, Math.ceil(adet / sutun));
/** Yeni İş pod sayısı: dolu podlar + her zaman YENI_IS_MIN_MASA boş (hazır) pod. */
export const yeniIsPodSayisi = (proje: number): number => proje + YENI_IS_MIN_MASA;
/** Raf ve kartlık birimi / satır: c=2 → 3, c=3 → 5, c=4 → 7 (dış duvara taşmaz). */
const uniteSutunu = (sutun: number): number => Math.floor((sutun * BOLGE_HUCRE - 2 * PAY + 0.1) / (UNITE_GENISLIK + 0.1));

/** Bölge derinlikleri; plan seçimi ve kurulum aynı ölçüyü kullanır (tek kaynak). */
export function bolgeOlcusu(cozum: Cozum, sutun: number): BolgeOlcusu {
  const grupSayisi = Math.ceil(cozum.salon.length / KANEPE_GRUP_KOLTUK);
  const kartlikSayisi = Math.ceil(cozum.kartlar.length / KARTLIK_KAPASITE);
  const rafSayisi = Math.ceil(cozum.arsiv.length / RAF_KAPASITE);
  const podSatir = satirSayisi(yeniIsPodSayisi(cozum.gecici.length), sutun);
  const dG = 2 * PAY + podSatir * POD_DERINLIK + (podSatir - 1) * POD_ARA;
  // Kahve köşesi son grubun ardındaki hücreyi alır (kanepe grubuyla çakışmaz).
  const grupSatir = satirSayisi(grupSayisi + 1, sutun);
  const kartSatir = kartlikSayisi === 0 ? 0 : Math.ceil(kartlikSayisi / uniteSutunu(sutun));
  const dSIcerik = 2 * PAY + grupSatir * GRUP_DERINLIK + (grupSatir - 1) * GRUP_ARA + kartSatir * (KARTLIK_SATIR + PAY);
  const dS = Math.max(6, dSIcerik);
  const rafSatir = satirSayisi(rafSayisi, uniteSutunu(sutun));
  const dA = Math.max(4, 2 * PAY + ARSIV_GIRIS + rafSatir * RAF_SATIR);
  return { dG, dS, dSIcerik, dA, toplam: dG + dS + dA };
}

export interface YanKurulum {
  /** Bloğun batı kenarı (= en uzun satırın sonu). */
  readonly xBati: number;
  readonly z0: number;
  /** Bina derinliği; fazlası salona eklenir. */
  readonly derinlik: number;
  readonly sutun: number;
  /** Satır koridor eksenleri; her biri için omurga giriş düğümü. */
  readonly satirZ: readonly number[];
}

export function yanBinayiKur(cozum: Cozum, k: YanKurulum, graf: GrafKurucu): YanBinaSonucu {
  const { xBati, z0, derinlik, sutun } = k;
  const icX0 = xBati + OMURGA_GENISLIK;
  const icX1 = icX0 + sutun * BOLGE_HUCRE;
  const omurgaX = xBati + OMURGA_GENISLIK / 2;
  const grupSayisi = Math.ceil(cozum.salon.length / KANEPE_GRUP_KOLTUK);
  const uniteSatir = uniteSutunu(sutun);
  const kartlikSayisi = Math.ceil(cozum.kartlar.length / KARTLIK_KAPASITE);
  const kartSatir = kartlikSayisi === 0 ? 0 : Math.ceil(kartlikSayisi / uniteSatir);
  const { dG, dS, dSIcerik, toplam } = bolgeOlcusu(cozum, sutun);
  const dSUzun = dS + Math.max(0, derinlik - toplam);

  const zG = z0;
  const zS = zG + dG;
  const zA = zS + dSUzun;
  const zSon = z0 + Math.max(derinlik, toplam);

  const yerler: Yer[] = [];
  const kapilar: Kapi[] = [];
  const omurga = new Map<number, string>();
  const omurgaDugumu = (z: number, id?: string): string => {
    const zr = yuvarla(z);
    const v = omurga.get(zr);
    if (v !== undefined) return v;
    const d = graf.dugum(id ?? `omurga:${zr}`, 'omurga', omurgaX, zr);
    omurga.set(zr, d);
    return d;
  };
  const girisler = k.satirZ.map((z, r) => omurgaDugumu(z, `omurga:giris:${r}`));

  const bolgeKapisi = (id: YanBolgeId, z: number): string => {
    const d = graf.dugum(`bolge-kapi:${id}`, 'bolge-kapi', icX0 + 0.4, z);
    graf.kenar(d, omurgaDugumu(z));
    kapilar.push({ id: `kapi:${ortakAlanId(id)}`, x: yuvarla(icX0), z: yuvarla(z), genislik: KAPI_GENISLIK, eksen: 'z', ic: d, dis: omurgaDugumu(z) });
    return d;
  };

  // Yeni İş / Geçici Ofis: proje başına pod, ardından hazır (boş) podlar; koltuk ve misafir koltuğu.
  // Koltuklar kapıya doğrudan değil, camı kesmeyen pod yollarıyla bağlanır.
  const gKapi = bolgeKapisi('gecici', zG + dG / 2);
  const podlar: Pod[] = [];
  const hazirPodlar: HazirPod[] = [];
  const podAdet = yeniIsPodSayisi(cozum.gecici.length);
  const podBaglanti = podYollari(graf, gKapi, zG + dG / 2, { x0: icX0, z0: zG, pay: PAY, ara: POD_ARA, sutun, adet: podAdet });
  for (let i = 0; i < podAdet; i++) {
    const p = cozum.gecici[i] ?? null;
    const px0 = icX0 + PAY + (i % sutun) * (POD_GENISLIK + POD_ARA);
    const pz0 = zG + PAY + Math.floor(i / sutun) * (POD_DERINLIK + POD_ARA);
    const cx = px0 + POD_GENISLIK / 2;
    const cz = pz0 + POD_DERINLIK / 2;
    const yerId = `yer:${ortakAlanId('gecici')}:${i}`;
    const koltuk = yerEkle(yerler, graf, p, 'pod-koltuk', yerId, 'gecici', cx - 0.6, cz, Math.PI / 2, podBaglanti[i] ?? gKapi, true);
    yerEkle(yerler, graf, p, 'pod-misafir', `${yerId}:misafir`, 'gecici', cx + 0.8, cz, -Math.PI / 2, koltuk, false);
    const sinir = dikdortgen(px0, pz0, px0 + POD_GENISLIK, pz0 + POD_DERINLIK);
    if (p) podlar.push({ id: `pod:${p.projeId}`, projeId: p.projeId, kurumId: p.kurumId, renk: p.renk, sinir });
    else hazirPodlar.push({ id: `pod:hazir:${i - cozum.gecici.length}`, sinir, yerId });
  }
  // Son pod satırında boş kalan hücreler: okuma köşesi (Yeni İş'te bekleyen müşteri için; oturma yeri değil).
  const geciciDekor = Array.from({ length: satirSayisi(podAdet, sutun) * sutun - podAdet }, (_, j) => {
    const i = podAdet + j;
    const px0 = icX0 + PAY + (i % sutun) * (POD_GENISLIK + POD_ARA);
    const pz0 = zG + PAY + Math.floor(i / sutun) * (POD_DERINLIK + POD_ARA);
    return dikdortgen(px0, pz0 + 0.1, px0 + POD_GENISLIK, pz0 + 0.1 + DEKOR_HUCRE_DERINLIK);
  });

  // Bekleme Salonu: U biçimli üçlü kanepe grupları; koltuk sayısı ceil(n/3)×3.
  // Salon derinlik fazlasıyla uzasa da kapı, kanepeler ve kartlık doğal ölçüde kalır; fazlası dekorla dolar.
  const sKapi = bolgeKapisi('salon', zS + dS / 2);
  const kanepeGruplari: KanepeGrubu[] = [];
  for (let g = 0; g < grupSayisi; g++) {
    const gx0 = icX0 + PAY + (g % sutun) * (GRUP_GENISLIK + GRUP_ARA);
    const gz0 = zS + PAY + Math.floor(g / sutun) * (GRUP_DERINLIK + GRUP_ARA);
    kanepeGruplari.push({ id: `kanepe-grubu:${g}`, sinir: dikdortgen(gx0, gz0, gx0 + GRUP_GENISLIK, gz0 + GRUP_DERINLIK) });
    const cx = gx0 + GRUP_GENISLIK / 2;
    const cz = gz0 + GRUP_DERINLIK / 2;
    const koltuklar: Array<[number, number, number]> = [[cx - 1.2, cz, Math.PI / 2], [cx, cz - 1.0, 0], [cx + 1.2, cz, -Math.PI / 2]];
    koltuklar.forEach(([x, z, yon], k) => {
      const sira = g * KANEPE_GRUP_KOLTUK + k;
      yerEkle(yerler, graf, cozum.salon[sira] ?? null, 'kanepe', `yer:${ortakAlanId('salon')}:${sira}`, 'salon', x, z, yon, sKapi, true);
    });
  }
  const kahveHucre = grupSayisi;
  const kahveKosesi = {
    x: yuvarla(icX0 + PAY + (kahveHucre % sutun) * (GRUP_GENISLIK + GRUP_ARA) + GRUP_GENISLIK / 2),
    z: yuvarla(zS + PAY + Math.floor(kahveHucre / sutun) * (GRUP_DERINLIK + GRUP_ARA) + 0.5),
  };
  // "Uzak projeler" kartlığı: kanepe gruplarının hemen altında; kart başına yer, düğümü salon kapısı.
  const kartZ0 = zS + dSIcerik - kartSatir * (KARTLIK_SATIR + PAY);
  const kartliklar = depolar(cozum.kartlar, KARTLIK_KAPASITE, uniteSatir, 'kartlik', icX0 + PAY, kartZ0, KARTLIK_SATIR + PAY, 0.3);
  cozum.kartlar.forEach((p, i) => {
    const u = kartliklar[Math.floor(i / KARTLIK_KAPASITE)];
    if (!u) return;
    const k = i % KARTLIK_KAPASITE;
    const x = u.sinir.x0 + 0.15 + (k % 6) * 0.3;
    yerEkle(yerler, graf, p, 'kart', `yer:${ortakAlanId('kart')}:${i}`, 'salon', x, u.sinir.z0 + 0.15, 0, sKapi, false, Math.floor(k / 6));
  });

  // Kanepe ızgarasının son satırında kahve köşesinden sonra kalan hücreler ve derinlik fazlası dekorla dolar
  // (dekor ızgarası kanepe gruplarıyla aynı sütunlarda).
  const grupSatir = satirSayisi(grupSayisi + 1, sutun);
  const bosHucreler = Array.from({ length: grupSatir * sutun - grupSayisi - 1 }, (_, i) => {
    const h = grupSayisi + 1 + i;
    const gx0 = icX0 + PAY + (h % sutun) * (GRUP_GENISLIK + GRUP_ARA);
    const gz0 = zS + PAY + Math.floor(h / sutun) * (GRUP_DERINLIK + GRUP_ARA);
    return dikdortgen(gx0, gz0, gx0 + GRUP_GENISLIK, gz0 + GRUP_DERINLIK);
  });
  const dekorlar = [
    ...bosHucreDekorlari(geciciDekor, 'gecici-dekor'), ...bosHucreDekorlari(bosHucreler, 'salon-dekor:hucre'),
    ...salonDekorlari(dikdortgen(icX0 + PAY, zS + dSIcerik, icX1, zA - PAY), sutun),
  ];

  // Arşiv / Depo (salonun hemen güneyinde bitişik): kapı yanında okuma masası, güneye doğru raf üniteleri (ünite = 4 raf × 5 kutu).
  const aKapiZ = zA + PAY + ARSIV_GIRIS / 2;
  const aKapi = bolgeKapisi('arsiv', aKapiZ);
  yerEkle(yerler, graf, null, 'okuma', `yer:${ortakAlanId('arsiv')}:okuma`, 'arsiv', icX0 + 1.6, aKapiZ, -Math.PI / 2, aKapi, true);
  const raflar = depolar(cozum.arsiv, RAF_KAPASITE, uniteSatir, 'raf', icX0 + PAY, zA + PAY + ARSIV_GIRIS, RAF_SATIR, 0.5, true);
  cozum.arsiv.forEach((p, i) => {
    const u = raflar[Math.floor(i / RAF_KAPASITE)];
    if (!u) return;
    const k = i % RAF_KAPASITE;
    const x = u.sinir.x0 + 0.2 + (k % RAF_KAT_KUTU) * 0.4;
    yerEkle(yerler, graf, p, 'raf-kutu', `yer:${ortakAlanId('arsiv')}:${i}`, 'arsiv', x, u.sinir.z0 + 0.25, 0, aKapi, false, Math.floor(k / RAF_KAT_KUTU));
  });

  // Omurga: kuzeyden güneye ardışık bağlanır.
  const sirali = [...omurga.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sirali.length; i++) {
    const a = sirali[i - 1];
    const b = sirali[i];
    if (a && b) graf.kenar(a[1], b[1]);
  }

  const say = (l: readonly YanProje[]) => ({ yerel: l.filter((p) => !p.uzak).length, uzak: l.filter((p) => p.uzak).length });
  const bolgeler: YanBolge[] = [
    { id: 'gecici', ad: 'Yeni İş / Geçici Ofis', sinir: dikdortgen(icX0, zG, icX1, zS), kapiDugumu: gKapi, bos: cozum.gecici.length === 0, sayac: say(cozum.gecici) },
    { id: 'salon', ad: 'Bekleme Salonu', sinir: dikdortgen(icX0, zS, icX1, zA), kapiDugumu: sKapi, bos: cozum.salon.length + cozum.kartlar.length === 0, sayac: say([...cozum.salon, ...cozum.kartlar]) },
    { id: 'arsiv', ad: 'Arşiv / Depo', sinir: dikdortgen(icX0, zA, icX1, zSon), kapiDugumu: aKapi, bos: cozum.arsiv.length === 0, sayac: say(cozum.arsiv) },
  ];
  return {
    yanBina: { bolgeler, podlar, hazirPodlar, kanepeGruplari, rafUniteleri: raflar, kartliklar, kahveKosesi, dekorlar },
    yerler, kapilar, sinir: dikdortgen(xBati, zG, icX1, zSon), girisler,
  };
}

/** Depolama birimleri; `tamSatir` ise birim sayısı tam satıra (boşları dahil) tamamlanır (raf sırası boş kalmaz). */
function depolar(
  liste: readonly YanProje[], kapasite: number, satirUnite: number, onek: string,
  x0: number, z0: number, satirAdimi: number, derinlik: number, tamSatir = false,
): Depolama[] {
  const gerekli = Math.ceil(liste.length / kapasite);
  const adet = tamSatir ? Math.max(1, Math.ceil(gerekli / satirUnite)) * satirUnite : gerekli;
  return Array.from({ length: adet }, (_, u) => {
    const ux0 = x0 + (u % satirUnite) * (UNITE_GENISLIK + 0.1);
    const uz0 = z0 + Math.floor(u / satirUnite) * satirAdimi;
    return {
      id: `${onek}:${u}`, sinir: dikdortgen(ux0, uz0, ux0 + UNITE_GENISLIK, uz0 + derinlik),
      kapasite, dolu: Math.max(0, Math.min(kapasite, liste.length - u * kapasite)),
    };
  });
}

function yerEkle(
  yerler: Yer[], graf: GrafKurucu, p: YanProje | null, tur: Yer['tur'], id: string, bolge: YanBolgeId,
  x: number, z: number, yon: number, bagli: string, dugumlu: boolean, seviye = 0,
): string {
  if (dugumlu) {
    graf.dugum(id, 'yer', x, z);
    graf.kenar(id, bagli);
  }
  const sahipli = p !== null && !p.uzak && (tur === 'pod-koltuk' || tur === 'kanepe');
  yerler.push({
    id, tur, bolge, kanatId: null, x: yuvarla(x), z: yuvarla(z), yon: yuvarla(yon), seviye,
    sahip: sahipli ? p.projeId : null, projeId: p?.projeId ?? null, kurumId: p?.kurumId ?? null,
    renk: p?.renk ?? null, uzak: p?.uzak ?? false, dugum: dugumlu ? id : bagli,
  });
  return dugumlu ? id : bagli;
}

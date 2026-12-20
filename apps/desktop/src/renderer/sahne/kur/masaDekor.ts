// Gerçek koltuklardan masa ve oda dekoru (23 Kas 2026): dolu her proje koltuğunun masasına hash tohumlu dağınıklık
// (kupa, defter, dosya yığını), genel odalarda proje koltuğu başına kurum renkli pano kartı ve ikinci köşe bitkisi.
// Saf, deterministik; yalnız mevcut `kutular` ve `bitkiler` listelerine ekler (yeni çizim çağrısı yok). Boş koltuk
// ve hazır pod'a hiçbir şey eklenmez.
import type { Oda, Yer, Yerlesim } from '@ofis/yerlesim';
import { KISISEL_KURUM, TOPLANTI_ODA_ID } from '@ofis/yerlesim';
import { guvenliRenk, kimlikHash } from '../mantik/renk.js';
import { MASA_YUKSEKLIK, RENK } from '../mantik/sabitler.js';
import { LUKS, bitki, kutu, odaCercevesi } from './dekorYardim.js';
import type { MobilyaOrnekleri } from './mobilyaOrnek.js';

const MY = MASA_YUKSEKLIK;
const KUPA_RENKLERI = ['#f4f1ea', '#d96a4f', '#4f8fd9', '#e3b341', '#5b9a6f'] as const;
const DEFTER_RENKLERI = ['#3d5a80', '#7a2e3a', '#5b7f5a', '#c9814f', '#6b5b95'] as const;
const KART_GENISLIK = 0.24;
const KART_ADIM = 0.3;

/** Dolu proje koltuğu: masasında laptop ve monitör olan, sahipli iş koltuğu (hazır pod ve boş koltuk değil). */
export function doluKoltukMu(y: Yer): boolean {
  return y.tur === 'koltuk' && y.projeId !== null && y.sahip !== null;
}

/** Odada proje koltuğu (dolu ya da boş) sayılan yerler. */
export function projeKoltuklari(y: Yerlesim, odaId: string): Yer[] {
  return y.yerler.filter((r) => r.tur === 'koltuk' && r.projeId !== null && r.bolge === odaId);
}

/** Pano, bitki ve halı alan "genel" oda: özel döşemesi (patron, toplantı, temsil, ortak proje, kişisel) olmayan. */
export function genelOdaMi(r: Oda): boolean {
  return !r.patron && !r.prestijli && !r.ortakProje && r.id !== TOPLANTI_ODA_ID && r.kurumId !== KISISEL_KURUM;
}

const pick = <T>(l: readonly T[], h: number): T => l[h % l.length] as T;

/** Bir masaya dağınıklık: kupa + (defter ya da dosya yığını); konum ve yön yer kimliğinin hash'inden. */
function masaDaginikligi(o: MobilyaOrnekleri, yer: Yer): number {
  const h = kimlikHash(yer.id);
  const sn = Math.sin(yer.yon);
  const cs = Math.cos(yer.yon);
  // Masa üstünde yerel (sag, ileri) → dünya; laptop ileri 0.72'de, monitör sağ +0.42/ileri 0.95'te.
  const nokta = (s: number, f: number): { x: number; z: number } => ({ x: yer.x + sn * f + cs * s, z: yer.z + cs * f - sn * s });
  const sol = nokta(-0.4 - (h % 3) * 0.02, 0.62 + ((h >> 3) % 3) * 0.05);
  const aci = ((h >> 5) % 21 - 10) * 0.03;
  if ((h >> 9) % 2 === 0) {
    o.kutular.push({ ...sol, y: MY + 0.01, sx: 0.2, sy: 0.02, sz: 0.28, ry: yer.yon + aci, renk: pick(DEFTER_RENKLERI, h >> 11) });
  } else {
    const kat = 2 + ((h >> 11) % 2);
    for (let i = 0; i < kat; i++) o.kutular.push({ ...sol, y: MY + 0.015 + i * 0.03, sx: 0.24, sy: 0.03, sz: 0.32, ry: yer.yon + aci + i * 0.12, renk: i % 2 === 0 ? '#e8d9a8' : '#cdb98a' });
  }
  const k = nokta(0.22 + ((h >> 13) % 3) * 0.03, 0.5);
  o.kutular.push({ ...k, y: MY + 0.045, sx: 0.08, sy: 0.09, sz: 0.08, renk: pick(KUPA_RENKLERI, h >> 15) });
  return 1;
}

/** Arka duvarda kurum renkli kart panosu: odadaki her proje koltuğu için bir kart; kartlar satır satır dizilir. */
function odaPanosu(o: MobilyaOrnekleri, r: Oda, koltuklar: readonly Yer[], kurumRengi: string | null): number {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  const sutun = Math.max(1, Math.min(8, Math.floor((2 * W - 1.2) / KART_ADIM)));
  const satir = Math.ceil(koltuklar.length / sutun);
  const pw = Math.min(2 * W - 0.8, sutun * KART_ADIM + 0.2);
  const ph = satir * 0.3 + 0.14;
  const cy = 1.75;
  kutu(o, c, 0, cy, 0.05, pw, ph, 0.03, LUKS.tahtaCerceve);
  kutu(o, c, 0, cy, 0.07, pw - 0.08, ph - 0.08, 0.02, '#d9c9a3');
  koltuklar.forEach((k, i) => {
    const sr = Math.floor(i / sutun);
    const sn = i % sutun;
    const satirAdet = sr === satir - 1 ? koltuklar.length - sr * sutun : sutun;
    const lx = (sn - (satirAdet - 1) / 2) * KART_ADIM;
    const ly = cy + ph / 2 - 0.07 - 0.15 - sr * 0.3;
    kutu(o, c, lx, ly, 0.09, KART_GENISLIK, 0.2, 0.015, guvenliRenk(k.renk ?? kurumRengi, RENK.kanatVarsayilan));
  });
  return koltuklar.length;
}

/**
 * Tüm dekoru ekler (mobilyaOrnekleri'nde yerler döngüsünden sonra tek çağrı). Dönen sayılar testler içindir:
 * `daginik` = dolu koltuk sayısı, `kart` = genel odalardaki proje koltuğu sayısı.
 */
export function masaDekoru(o: MobilyaOrnekleri, y: Yerlesim): { daginik: number; kart: number } {
  let daginik = 0;
  for (const yer of y.yerler) if (doluKoltukMu(yer)) daginik += masaDaginikligi(o, yer);
  let kart = 0;
  for (const r of y.odalar) {
    if (!genelOdaMi(r)) continue;
    const koltuklar = projeKoltuklari(y, r.id);
    if (koltuklar.length === 0) continue;
    const kurum = y.kanatlar.find((k) => k.id === r.kanatId)?.renk ?? null;
    kart += odaPanosu(o, r, koltuklar, r.renk ?? kurum);
    const c = odaCercevesi(r);
    // İkinci köşe bitkisi: odanın ön (kapı) tarafındaki köşede; birincisi arka köşede zaten var.
    bitki(o, c, c.genislik / 2 - 0.45, c.derinlik - 0.45, 0.85);
  }
  return { daginik, kart };
}

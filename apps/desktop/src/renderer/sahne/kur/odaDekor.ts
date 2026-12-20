// Özel oda döşemesi (22 Kas 2026): Patron Odası (ceviz yönetici masası, deri misafir köşesi, çift kitaplık),
// prestijli kurum odası (ahşap panelde amblem plakası, toplantı masası), kişisel asistan odası (sıcak köşe),
// ortak proje odası (yazı tahtası) ve kayıt modunun Toplantı Odası. Saf; örnekler mevcut kümelere eklenir.
import { KISISEL_KURUM, TOPLANTI_ODA_ID } from '@ofis/yerlesim';
import type { Oda } from '@ofis/yerlesim';
import { PLAKA_CERCEVE, PLAKA_DERINLIK, PLAKA_OLCU, PLAKA_Y } from '../mantik/amblem.js';
import { guvenliRenk } from '../mantik/renk.js';
import { MASA_YUKSEKLIK, RENK } from '../mantik/sabitler.js';
import { LUKS, alt, bitki, don, kitaplik, kutu, lamba, odaCercevesi, yumusakKoltuk } from './dekorYardim.js';
import type { Yerel } from './dekorYardim.js';
import type { MobilyaOrnekleri } from './mobilyaOrnek.js';

const MY = MASA_YUKSEKLIK;
/** Toplantı masası için masanın yanında gereken en az boşluk (m). */
const TOPLANTI_BOSLUK = 2.0;

/** Masanın yerel çerçevedeki x aralığı ve merkez derinliği. */
function masaYerel(r: Oda, c: Yerel): { a: number; b: number; lz: number } {
  const p = (x: number, z: number) => ({ lx: (x - c.x) * Math.cos(c.ry), lz: (z - c.z) * Math.cos(c.ry) });
  const u = p(r.masa.x0, r.masa.z0);
  const v = p(r.masa.x1, r.masa.z1);
  return { a: Math.min(u.lx, v.lx), b: Math.max(u.lx, v.lx), lz: (u.lz + v.lz) / 2 };
}

/** Patron odasının bölgeleri (yerel): masa, batıda küçük toplantı köşesi, doğuda oturma köşesi. Halılar da buradan. */
export function patronBolgeleri(r: Oda): { mx: number; mlz: number; mw: number; tx: number; tz: number; kx: number; kz: number } {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  const m = masaYerel(r, c);
  return {
    mx: (m.a + m.b) / 2, mlz: m.lz, mw: m.b - m.a, tx: (-W + 0.6 + m.a) / 2, tz: Math.min(3.1, c.derinlik - 1.5),
    kx: W - 1.6, kz: Math.min(2.4, c.derinlik / 2),
  };
}

/** Patron odası: ana masa yerleşimin `masa`sında; koltuk ve laptop patron mesh'indedir. Ölçüler oda genişliğine göre. */
export function patronOdasiDekor(o: MobilyaOrnekleri, r: Oda): void {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  const D = c.derinlik;
  const { mx, mlz, mw, tx, tz, kx, kz } = patronBolgeleri(r);
  // Geniş ceviz yönetici masası: kalın tabla, iki keson, ön panel ve pirinç şerit.
  kutu(o, c, mx, MY - 0.03, mlz, mw, 0.06, 1.1, LUKS.ceviz);
  for (const s of [-1, 1]) kutu(o, c, mx + s * (mw / 2 - 0.3), (MY - 0.06) / 2, mlz, 0.55, MY - 0.06, 1.0, LUKS.cevizKoyu);
  kutu(o, c, mx, 0.42, mlz + 0.5, mw - 1.1, 0.6, 0.04, LUKS.cevizKoyu);
  kutu(o, c, mx, MY - 0.045, mlz + 0.556, mw, 0.025, 0.015, LUKS.pirinc);
  kutu(o, c, mx - 0.95, MY + 0.03, mlz, 0.36, 0.05, 0.26, '#26292e');
  kutu(o, c, mx - 0.6, MY + 0.06, mlz - 0.2, 0.07, 0.12, 0.07, LUKS.pirinc);
  const ml = don(c, mx + 1.05, mlz - 0.15);
  o.lambalar.push({ ...ml, y: MY + 0.38, sx: 0.7, sy: 0.7, sz: 0.7, renk: RENK.lambaKapali });
  o.kutular.push({ ...ml, y: MY + 0.18, sx: 0.03, sy: 0.36, sz: 0.03, renk: LUKS.pirinc });
  // Misafir koltukları masaya bakar; arkada isim tabelasının altında alçak konsol.
  for (const s of [-1, 1]) o.koltuklar.push({ ...don(c, mx + s * 0.6, mlz + 1.15), y: 0, ry: c.ry + Math.PI });
  kutu(o, c, mx, 0.3, 0.27, 2.0, 0.6, 0.4, LUKS.cevizKoyu);
  kutu(o, c, mx, 0.61, 0.27, 2.02, 0.02, 0.42, LUKS.pirinc);
  // Batı duvarı boyunca çift kitaplık; önünde dört kişilik küçük toplantı masası.
  for (const lz of [1.05, 2.3]) kitaplik(o, alt(c, -W + 0.22, lz, Math.PI / 2), 1.2, 2.0, `${r.id}:kitap:${lz}`);
  if (tx + 0.9 < mx - mw / 2) {
    kutu(o, c, tx, MY - 0.025, tz, 1.0, 0.05, 1.0, LUKS.ceviz);
    kutu(o, c, tx, (MY - 0.05) / 2, tz, 0.16, MY - 0.05, 0.16, LUKS.cevizKoyu);
    kutu(o, c, tx, MY + 0.002, tz, 0.5, 0.004, 0.5, LUKS.pirinc);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      o.koltuklar.push({ ...don(c, tx - Math.sin(a) * 0.78, tz - Math.cos(a) * 0.78), y: 0, ry: c.ry + a });
    }
  }
  // Deri kanepe + sehpa + kulüp koltuğu köşesi doğu (yerel +x) yanında.
  yumusakKoltuk(o, alt(c, kx + 1.05, kz, -Math.PI / 2), 1.9);
  kutu(o, c, kx, 0.42, kz, 0.65, 0.05, 1.1, LUKS.ceviz);
  kutu(o, c, kx, 0.2, kz, 0.5, 0.38, 0.9, LUKS.cevizKoyu);
  kutu(o, c, kx, 0.475, kz + 0.2, 0.22, 0.06, 0.22, LUKS.pirinc);
  yumusakKoltuk(o, alt(c, kx - 0.95, kz, Math.PI / 2), 0.7);
  // Zemin lambaları ve bitkiler.
  const l1 = don(c, W - 0.35, 0.4);
  lamba(o, l1.x, l1.z, 1.7, true);
  const l2 = don(c, -W + 0.35, 3.3);
  lamba(o, l2.x, l2.z, 1.6, false);
  for (const s of [-1, 1]) bitki(o, c, mx + s * 1.95, 0.45, 1.0);
  for (const s of [-1, 1]) bitki(o, c, s * (W - 0.45), D - 0.45, 1.15);
  o.isikNoktalari.push({ ...don(c, mx, mlz), y: 2.2 });
}

/** Uzun toplantı masası (yerel x boyunca) ve iki yanında koltuklar; üstünde sarkıt lambalar. */
function toplantiMasasi(o: MobilyaOrnekleri, c: Yerel, tx: number, tz: number, uzunluk: number, serit: string): void {
  kutu(o, c, tx, MY - 0.025, tz, uzunluk, 0.05, 1.1, LUKS.ceviz);
  for (const s of [-1, 1]) kutu(o, c, tx + s * (uzunluk / 2 - 0.35), (MY - 0.05) / 2, tz, 0.14, MY - 0.05, 0.7, LUKS.cevizKoyu);
  kutu(o, c, tx, MY + 0.002, tz, uzunluk - 0.4, 0.004, 0.3, serit);
  const n = Math.max(2, Math.floor(uzunluk / 0.75));
  for (let i = 0; i < n; i++) {
    const lx = tx - uzunluk / 2 + ((i + 0.5) * uzunluk) / n;
    o.koltuklar.push({ ...don(c, lx, tz - 0.8), y: 0, ry: c.ry }, { ...don(c, lx, tz + 0.8), y: 0, ry: c.ry + Math.PI });
  }
  for (const s of [-1, 1]) {
    const p = don(c, tx + s * uzunluk * 0.25, tz);
    o.lambalar.push({ ...p, y: 2.05, sx: 0.8, sy: 0.8, sz: 0.8, renk: RENK.lambaKapali });
    o.kutular.push({ ...p, y: 2.45, sx: 0.02, sy: 0.6, sz: 0.02, renk: RENK.cerceve });
  }
  o.isikNoktalari.push({ ...don(c, tx, tz), y: 2.2 });
}

/**
 * Prestijli kurum odası (temsil): arka duvarın ortasında ahşap panel, pirinç çerçeveli büyük plaka (amblem yüzü ayrı
 * mesh), iki aplik; masanın geniş yanında kurum şeritli toplantı masası; köşelerde ve panel yanlarında bitkiler.
 */
export function prestijOdasiDekor(o: MobilyaOrnekleri, r: Oda, kurumRengi: string | null): void {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  const D = c.derinlik;
  const renk = guvenliRenk(r.renk ?? kurumRengi, RENK.kanatVarsayilan);
  const pg = Math.max(PLAKA_CERCEVE + 0.4, Math.min(3.0, 2 * W - 3));
  kutu(o, c, 0, 1.1, PLAKA_DERINLIK.panel, pg, 2.1, 0.05, LUKS.panel);
  kutu(o, c, 0, 0.1, PLAKA_DERINLIK.panel + 0.03, pg, 0.12, 0.02, renk);
  kutu(o, c, 0, 2.12, PLAKA_DERINLIK.panel + 0.03, pg + 0.04, 0.04, 0.03, LUKS.pirinc);
  kutu(o, c, 0, PLAKA_Y, PLAKA_DERINLIK.cerceve, PLAKA_CERCEVE, PLAKA_CERCEVE, 0.03, LUKS.pirinc);
  kutu(o, c, 0, PLAKA_Y, PLAKA_DERINLIK.plaka, PLAKA_OLCU, PLAKA_OLCU, 0.03, LUKS.plaka);
  for (const s of [-1, 1]) {
    const p = don(c, s * (pg / 2 - 0.25), PLAKA_DERINLIK.yuz);
    o.lambalar.push({ ...p, y: 1.95, sx: 0.45, sy: 0.45, sz: 0.45, renk: RENK.lambaKapali });
  }
  // Toplantı masası: masanın daha geniş boş yanında, oda genişliğiyle büyür.
  const m = masaYerel(r, c);
  const sol = m.a + W;
  const sag = W - m.b;
  const bosluk = Math.max(sol, sag);
  if (bosluk >= TOPLANTI_BOSLUK) {
    const tx = sol >= sag ? -W + sol / 2 : W - sag / 2;
    toplantiMasasi(o, c, tx, Math.min(D / 2 + 0.2, D - 1.6), Math.min(bosluk - 1.4, 3.0), renk);
  }
  for (const s of [-1, 1]) {
    bitki(o, c, s * (W - 0.45), D - 0.45, 1.1);
    bitki(o, c, s * (pg / 2 + 0.5), 0.45, 0.95);
  }
}

/** Kayıt modundaki Toplantı Odası: nötr, kurumsuz; uzun toplantı masası, arka duvarda yazı tahtası. */
export function toplantiOdasiDekor(o: MobilyaOrnekleri, r: Oda): void {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  const m = masaYerel(r, c);
  toplantiMasasi(o, c, 0, m.lz, Math.min(2 * W - 3, 5.0), LUKS.tahtaCerceve);
  kutu(o, c, 0, 1.6, 0.06, 2.4, 1.0, 0.02, LUKS.tahtaCerceve);
  kutu(o, c, 0, 1.6, 0.08, 2.3, 0.9, 0.02, LUKS.tahta);
  for (const s of [-1, 1]) {
    bitki(o, c, s * (W - 0.45), 0.45, 1.0);
    bitki(o, c, s * (W - 0.45), c.derinlik - 0.45, 0.9);
  }
}

/** Kişisel asistan odası: kumaş okuma koltuğu, sehpa lambası, uzun kitaplık, duvarda kurum renkli tablo. */
export function kisiselOdaDekor(o: MobilyaOrnekleri, r: Oda, kurumRengi: string | null): void {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  const D = c.derinlik;
  const renk = guvenliRenk(r.renk ?? kurumRengi, RENK.kanatVarsayilan);
  const m = masaYerel(r, c);
  if (m.a + W >= 1.4) {
    yumusakKoltuk(o, alt(c, -W + 0.65, 3.4, Math.PI / 2), 0.7, LUKS.kumas, '#8e5534');
    kutu(o, c, -W + 0.5, 0.28, 2.6, 0.4, 0.56, 0.4, LUKS.ceviz);
    const l = don(c, -W + 0.5, 2.6);
    o.lambalar.push({ ...l, y: 0.56 + 0.36, sx: 0.6, sy: 0.6, sz: 0.6, renk: RENK.lambaKapali });
    o.kutular.push({ ...l, y: 0.56 + 0.17, sx: 0.03, sy: 0.34, sz: 0.03, renk: RENK.cerceve });
  }
  if (W - m.b >= 0.7) kitaplik(o, alt(c, W - 0.2, 3.0, -Math.PI / 2), 1.1, 1.8, `${r.id}:kitap`, '#8a6a4a');
  kutu(o, c, -0.9, 1.6, 0.06, 0.74, 0.54, 0.03, '#3a2a1f');
  kutu(o, c, -0.9, 1.6, 0.08, 0.62, 0.42, 0.02, renk);
  bitki(o, c, W - 0.45, D - 0.45, 0.9);
}

/** Ortak proje odası: nötr ama düzgün; arka duvarda yazı tahtası, ön köşede bitki. */
export function projeOdasiDekor(o: MobilyaOrnekleri, r: Oda): void {
  const c = odaCercevesi(r);
  const W = c.genislik / 2;
  kutu(o, c, 0, 1.7, 0.06, 1.9, 0.9, 0.02, LUKS.tahtaCerceve);
  kutu(o, c, 0, 1.7, 0.08, 1.8, 0.8, 0.02, LUKS.tahta);
  kutu(o, c, 0, 1.25, 0.11, 0.8, 0.03, 0.06, LUKS.tahtaCerceve);
  bitki(o, c, W - 0.45, c.derinlik - 0.45, 0.9);
}

/** Odanın türüne göre özel döşeme; patron ve toplantı odasında genel masa/raf çizilmez (true döner). */
export function odaDekoru(o: MobilyaOrnekleri, r: Oda, kurumRengi: string | null): boolean {
  if (r.patron) {
    patronOdasiDekor(o, r);
    return true;
  }
  if (r.id === TOPLANTI_ODA_ID) {
    toplantiOdasiDekor(o, r);
    return true;
  }
  if (r.prestijli) prestijOdasiDekor(o, r, kurumRengi);
  else if (r.ortakProje) projeOdasiDekor(o, r);
  else if (r.kurumId === KISISEL_KURUM) kisiselOdaDekor(o, r, kurumRengi);
  return false;
}

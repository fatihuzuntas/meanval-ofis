// Bekleme Salonu dekoru (22 Kas 2026): yerleşimin `yanBina.dekorlar` hücreleri mevcut kanepe, kutu, lamba ve
// saksı kümeleriyle çizilir (yeni çizim çağrısı yok). Oturma yeri değildir; karakter buraya oturmaz.
import type { SalonDekoru, Yerlesim } from '@ofis/yerlesim';
import { RENK } from '../mantik/sabitler.js';
import { LUKS, alt, bitki, don, kitaplik, kutu, lamba } from './dekorYardim.js';
import type { Yerel } from './dekorYardim.js';
import type { MobilyaOrnekleri } from './mobilyaOrnek.js';

/** Kanepe modülü (kanepe kümesi): yerel konum ve ek dönüş. */
function kanepe(o: MobilyaOrnekleri, c: Yerel, lx: number, lz: number, ek = 0): void {
  o.kanepeler.push({ ...don(c, lx, lz), y: 0, ry: c.ry + ek });
}

/** U'ya yakın oturma grubu: arkada iki modül, yanda bir modül, ortada sehpa, köşede lamba ve bitki. */
function kanepeGrubu(o: MobilyaOrnekleri, c: Yerel): void {
  kanepe(o, c, -0.46, -0.85);
  kanepe(o, c, 0.46, -0.85);
  kanepe(o, c, 1.35, 0.15, -Math.PI / 2);
  kutu(o, c, 0.1, 0.2, 0.25, 1.0, 0.4, 0.6, RENK.sehpa);
  kutu(o, c, 0.3, 0.44, 0.25, 0.1, 0.08, 0.1, '#f4f1ea');
  const l = don(c, -1.45, -1.1);
  lamba(o, l.x, l.z, 1.5, false);
  bitki(o, c, -1.45, 1.0, 0.85);
}

/** Okuma köşesi: arkada kitaplık, önde iki koltuk modülü ve aralarında yan sehpa + lamba. */
function okumaKosesi(o: MobilyaOrnekleri, c: Yerel, anahtar: string): void {
  kitaplik(o, alt(c, 0, -1.25), 2.2, 1.6, anahtar, '#8a6a4a');
  kanepe(o, c, -0.75, 0.05, 0.25);
  kanepe(o, c, 0.75, 0.05, -0.25);
  kutu(o, c, 0, 0.25, -0.1, 0.42, 0.5, 0.42, LUKS.ceviz);
  const l = don(c, 0, -0.1);
  o.lambalar.push({ ...l, y: 0.5 + 0.36, sx: 0.6, sy: 0.6, sz: 0.6, renk: RENK.lambaKapali });
  o.kutular.push({ ...l, y: 0.5 + 0.17, sx: 0.03, sy: 0.34, sz: 0.03, renk: RENK.cerceve });
  bitki(o, c, 1.5, -1.15, 0.9);
}

/** Kahve barı: tezgâh, üst tabla, makine, fincanlar, üç tabure, arkada raf ve iki sarkıt lamba. */
function kahveBari(o: MobilyaOrnekleri, c: Yerel): void {
  kutu(o, c, 0, 0.5, -0.55, 2.4, 1.0, 0.6, RENK.kahve);
  kutu(o, c, 0, 1.02, -0.55, 2.5, 0.04, 0.7, '#e8e2d6');
  kutu(o, c, -0.7, 1.22, -0.65, 0.34, 0.36, 0.3, RENK.laptop);
  for (const lx of [0.1, 0.3, 0.5]) kutu(o, c, lx, 1.09, -0.5, 0.08, 0.1, 0.08, lx === 0.3 ? '#d96a4f' : '#f4f1ea');
  kutu(o, c, 0, 1.6, -1.3, 2.4, 0.04, 0.26, RENK.raf);
  for (const lx of [-0.8, 0, 0.8]) {
    kutu(o, c, lx, 0.72, 0.2, 0.34, 0.05, 0.34, RENK.koltuk);
    kutu(o, c, lx, 0.36, 0.2, 0.05, 0.7, 0.05, RENK.cerceve);
  }
  for (const lx of [-0.6, 0.6]) {
    const p = don(c, lx, -0.55);
    o.lambalar.push({ ...p, y: 2.05, sx: 0.8, sy: 0.8, sz: 0.8, renk: RENK.lambaKapali });
    o.kutular.push({ ...p, y: 2.45, sx: 0.02, sy: 0.6, sz: 0.02, renk: RENK.cerceve });
  }
  bitki(o, c, 1.5, -1.15, 0.9);
}

function dekorCiz(o: MobilyaOrnekleri, d: SalonDekoru): void {
  const c: Yerel = { x: d.x, z: d.z, ry: d.yon };
  if (d.tur === 'kanepe-grubu') kanepeGrubu(o, c);
  else if (d.tur === 'okuma-kosesi') okumaKosesi(o, c, d.id);
  else if (d.tur === 'kahve-bari') kahveBari(o, c);
  else bitki(o, c, 0, 0, 1.0);
}

/** Salon dekorlarının mobilya örnekleri (deterministik sıra). */
export function salonDekorOrnekleri(o: MobilyaOrnekleri, y: Yerlesim): void {
  for (const d of y.yanBina.dekorlar) dekorCiz(o, d);
}

// Yapı dekoru (22 Kas 2026): özel odaların halıları (patron, prestij, kişisel, proje), salonun sıcak zemini ve
// dekor halıları, prestij camlarının pirinç çerçevesi ve koyu süpürgeliği, Yeni İş'in hazır pod camları. Saf.
import { KISISEL_KURUM, TOPLANTI_ODA_ID } from '@ofis/yerlesim';
import type { Oda, Yerlesim } from '@ofis/yerlesim';
import { CERCEVE_KALINLIK, RENK } from '../mantik/sabitler.js';
import { guvenliRenk, kimlikHash } from '../mantik/renk.js';
import { don, odaCercevesi } from './dekorYardim.js';
import type { Yerel } from './dekorYardim.js';
import type { Ornek } from './kume.js';
import { genelOdaMi, projeKoltuklari } from './masaDekor.js';
import { patronBolgeleri } from './odaDekor.js';

export const PIRINC_CERCEVE = '#b8955a';
export const SUPURGELIK = '#2a2320';
export const YENI_IS_CERCEVE = '#3fae86';
export const SALON_ZEMIN = '#d6c6aa';
const PATRON_HALI = { kenar: '#9c7b45', ic: '#3d1f2a', oturma: '#26324a' } as const;
const SALON_HALILARI = ['#8f6b5a', '#7d8f7a', '#a98a64', '#6f7f99', '#9a6f73'] as const;

/** Bordürlü halı: kenar düzlemi + içte bir tık yüksekte iç düzlem (yerel merkez, ölçüler). */
function hali(
  l: Ornek[], c: Yerel, lx: number, lz: number, w: number, d: number, kenar: string, ic: string | null, pay = 0.16, y = 0.004,
): void {
  const p = don(c, lx, lz);
  l.push({ ...p, y, sx: w, sy: 1, sz: d, renk: kenar });
  if (ic !== null) l.push({ ...p, y: y + 0.002, sx: w - 2 * pay, sy: 1, sz: d - 2 * pay, renk: ic });
}

/** Özel odaların zemin halıları. */
export function odaHalilari(y: Yerlesim): Ornek[] {
  const l: Ornek[] = [];
  for (const r of y.odalar) {
    const c = odaCercevesi(r);
    const W = c.genislik / 2;
    const D = c.derinlik;
    const kurum = guvenliRenk(r.renk ?? y.kanatlar.find((k) => k.id === r.kanatId)?.renk, RENK.kanatVarsayilan);
    if (r.patron) {
      const b = patronBolgeleri(r);
      hali(l, c, b.mx, b.mlz + 0.45, 3.4, 3.0, PATRON_HALI.kenar, PATRON_HALI.ic);
      hali(l, c, b.kx, b.kz, 2.6, 2.2, PATRON_HALI.kenar, PATRON_HALI.oturma, 0.1);
      if (b.tx + 0.9 < b.mx - b.mw / 2) hali(l, c, b.tx, b.tz, 2.3, 2.3, PATRON_HALI.kenar, PATRON_HALI.oturma, 0.1);
    } else if (r.prestijli) {
      // Temsil odası: kurum renkli geniş bordür, ince pirinç iç çizgi, krem iç alan.
      hali(l, c, 0, D / 2, 2 * W - 0.8, D - 0.8, kurum, PIRINC_CERCEVE, 0.34);
      hali(l, c, 0, D / 2, 2 * W - 1.52, D - 1.52, PIRINC_CERCEVE, '#e9dfcc', 0.05, 0.008);
    }
    else if (r.id === TOPLANTI_ODA_ID) hali(l, c, 0, D / 2, 2 * W - 1.6, D - 1.2, '#6f7782', '#a9b0b8', 0.12);
    else if (r.ortakProje) hali(l, c, 0, D / 2 + 0.1, 2 * W - 1.4, D - 1.6, '#8d98a5', '#aab4bf', 0.1);
    else if (r.kurumId === KISISEL_KURUM) hali(l, c, 0, D / 2 + 0.2, 2 * W - 1.2, D - 1.4, kurum, '#d9b48f', 0.14);
    // Genel oda: proje koltuğu varsa kurum tonlu halı (bordür kurum rengi, iç krem).
    else if (genelOdaMi(r) && projeKoltuklari(y, r.id).length > 0) hali(l, c, 0, D / 2 + 0.1, 2 * W - 1.4, D - 1.6, kurum, '#e6dccb', 0.12);
  }
  return l;
}

/** Salon: sıcak zemin + dekor hücrelerinin halıları (gri halı boş kalmaz). */
export function salonZemini(y: Yerlesim): Ornek[] {
  const l: Ornek[] = [];
  const salon = y.yanBina.bolgeler.find((b) => b.id === 'salon');
  if (salon) {
    const s = salon.sinir;
    l.push({ x: (s.x0 + s.x1) / 2, y: 0.001, z: (s.z0 + s.z1) / 2, sx: s.x1 - s.x0 - 0.1, sy: 1, sz: s.z1 - s.z0 - 0.1, renk: SALON_ZEMIN });
  }
  for (const d of y.yanBina.dekorlar) {
    const c: Yerel = { x: d.x, z: d.z, ry: d.yon };
    const renk = SALON_HALILARI[kimlikHash(d.id) % SALON_HALILARI.length] ?? SALON_HALILARI[0];
    if (d.tur === 'kanepe-grubu') hali(l, c, 0.1, -0.1, 3.4, 2.7, renk, null);
    else if (d.tur === 'okuma-kosesi') hali(l, c, 0, -0.2, 3.0, 2.4, renk, '#e3d6bf', 0.12);
    else if (d.tur === 'kahve-bari') hali(l, c, 0, -0.2, 3.2, 1.9, '#8b8580', null);
  }
  return l;
}

/** Prestij/patron odası camı pirinç çerçeveli olur. */
export function ozelCam(r: Oda): boolean {
  return r.patron || r.prestijli;
}

/** Cam parçalarının dibinde koyu süpürgelik (prestij aksanı). */
export function supurgelikler(cam: readonly Ornek[]): Ornek[] {
  const k = CERCEVE_KALINLIK * 1.4;
  return cam.map((c) => ({ x: c.x, y: 0.06, z: c.z, sx: Math.max(c.sx ?? 0, k), sy: 0.12, sz: Math.max(c.sz ?? 0, k), renk: SUPURGELIK }));
}

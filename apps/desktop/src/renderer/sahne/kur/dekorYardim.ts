// Dekor yardımcıları (22 Kas 2026): yerel çerçevede kutu, kitaplık, deri/kumaş koltuk, lamba. Saf; örnekler
// mevcut kümelere (mobilya-kutu, lamba, saksı) eklenir, yeni çizim çağrısı açmaz.
import type { Oda } from '@ofis/yerlesim';
import { RENK } from '../mantik/sabitler.js';
import { kimlikHash } from '../mantik/renk.js';
import type { MobilyaOrnekleri } from './mobilyaOrnek.js';

/** Prestij paleti: ceviz, pirinç, deri, plaka. */
export const LUKS = {
  ceviz: '#5b3a24',
  cevizKoyu: '#3b2416',
  pirinc: '#c9a86a',
  deri: '#6e3b24',
  deriKoyu: '#4a2717',
  plaka: '#18202c',
  panel: '#2b2320',
  kumas: '#c27c4e',
  krem: '#efe6d4',
  tahta: '#f4f6f8',
  tahtaCerceve: '#9aa3ad',
} as const;

export const KITAP_RENKLERI = ['#8c5a3c', '#3d5a80', '#c9814f', '#5b7f5a', '#d9c9a3', '#7a2e3a'] as const;

/** Yerel çerçeve: orijin (x, z), y ekseni etrafında `ry` dönük; yerel +z = (sin ry, cos ry). */
export interface Yerel {
  readonly x: number;
  readonly z: number;
  readonly ry: number;
}

/** Yerel (lx, lz) → dünya (x, z). */
export function don(c: Yerel, lx: number, lz: number): { x: number; z: number } {
  const cs = Math.cos(c.ry);
  const sn = Math.sin(c.ry);
  return { x: c.x + lx * cs + lz * sn, z: c.z - lx * sn + lz * cs };
}

/** Odanın yerel çerçevesi: orijin arka duvarın ortası, +z odanın içine (kapıya) doğru. */
export function odaCercevesi(r: Oda): Yerel & { readonly genislik: number; readonly derinlik: number } {
  const kuzey = r.taraf === 'kuzey';
  return {
    x: (r.sinir.x0 + r.sinir.x1) / 2, z: kuzey ? r.sinir.z0 : r.sinir.z1, ry: kuzey ? 0 : Math.PI,
    genislik: r.sinir.x1 - r.sinir.x0, derinlik: r.sinir.z1 - r.sinir.z0,
  };
}

/** Yerel konumda kutu (dönüş çerçeveyle + `ek`). */
export function kutu(
  o: MobilyaOrnekleri, c: Yerel, lx: number, y: number, lz: number, sx: number, sy: number, sz: number, renk: string, ek = 0,
): void {
  o.kutular.push({ ...don(c, lx, lz), y, sx, sy, sz, ry: c.ry + ek, renk });
}

/** Alt çerçeve: `c` içinde (lx, lz) noktasında `ek` dönük yeni yerel çerçeve. */
export function alt(c: Yerel, lx: number, lz: number, ek = 0): Yerel {
  return { ...don(c, lx, lz), ry: c.ry + ek };
}

/** Ayaklı lamba: ayak kutularda, ışıklı başlık ayrı. */
export function lamba(o: MobilyaOrnekleri, x: number, z: number, boy: number, isik: boolean): void {
  o.kutular.push({ x, y: boy / 2, z, sx: 0.04, sy: boy, sz: 0.04, renk: RENK.cerceve }, { x, y: 0.02, z, sx: 0.3, sy: 0.04, sz: 0.3, renk: RENK.cerceve });
  o.lambalar.push({ x, y: boy, z, sx: 1, sy: 1, sz: 1, renk: RENK.lambaKapali });
  if (isik) o.isikNoktalari.push({ x, y: boy + 0.3, z });
}

/** Saksı bitkisi (yerel konum, ölçek). */
export function bitki(o: MobilyaOrnekleri, c: Yerel, lx: number, lz: number, olcek = 1): void {
  o.bitkiler.push({ ...don(c, lx, lz), y: 0, sx: olcek, sy: olcek, sz: olcek });
}

/** Kitaplık: önü yerel +z; raflar ve hash renkli kitaplar. `c` kitaplığın taban ortası. */
export function kitaplik(o: MobilyaOrnekleri, c: Yerel, genislik: number, boy: number, anahtar: string, govde: string = LUKS.ceviz): void {
  const d = 0.36;
  kutu(o, c, 0, boy / 2, -d / 2 + 0.02, genislik, boy, 0.04, govde);
  for (const lx of [-genislik / 2, genislik / 2]) kutu(o, c, lx, boy / 2, 0, 0.04, boy, d, govde);
  const kat = Math.max(2, Math.round(boy / 0.45));
  const adim = boy / kat;
  for (let i = 0; i <= kat; i++) kutu(o, c, 0, Math.min(boy - 0.02, i * adim + 0.02), 0, genislik, 0.04, d, govde);
  const adet = Math.max(3, Math.floor((genislik - 0.1) / 0.14));
  for (let i = 0; i < kat; i++) {
    for (let j = 0; j < adet; j++) {
      const h = kimlikHash(`${anahtar}:${i}:${j}`);
      if (h % 7 === 0) continue;
      const by = 0.24 + (h % 5) * 0.025;
      const lx = -genislik / 2 + 0.08 + j * ((genislik - 0.16) / Math.max(1, adet - 1));
      kutu(o, c, lx, i * adim + 0.04 + by / 2, 0.02, 0.1, by, 0.24, KITAP_RENKLERI[h % KITAP_RENKLERI.length] ?? RENK.kitap);
    }
  }
}

/** Kulüp koltuğu / kanepe: önü yerel +z; `uzunluk` oturma genişliği. Kutulardan (deri ya da kumaş). */
export function yumusakKoltuk(o: MobilyaOrnekleri, c: Yerel, uzunluk: number, renk: string = LUKS.deri, koyu: string = LUKS.deriKoyu): void {
  kutu(o, c, 0, 0.12, 0, uzunluk, 0.24, 0.85, koyu);
  kutu(o, c, 0, 0.32, 0.04, uzunluk - 0.1, 0.16, 0.74, renk);
  kutu(o, c, 0, 0.62, -0.33, uzunluk, 0.5, 0.2, renk);
  for (const lx of [-uzunluk / 2 - 0.06, uzunluk / 2 + 0.06]) kutu(o, c, lx, 0.3, 0, 0.14, 0.6, 0.85, koyu);
}

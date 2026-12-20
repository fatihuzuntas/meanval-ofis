// Yeni İş pod yolları (23 Kas 2026): kenarlar kapalı pod camını (kuzey, güney, doğu) kesmez. Bölge kapısı →
// batı şeridi → satır arası geçit → sütun arası geçit → podun açık batı yüzü.
import { GrafKurucu, POD_DERINLIK, POD_GENISLIK, yuvarla } from './sabitler.js';

export interface PodIzgarasi {
  /** Bölgenin batı iç kenarı ve kuzey kenarı. */
  readonly x0: number;
  readonly z0: number;
  /** Bölge kenarı ile ilk pod arası ve podlar arası boşluk. */
  readonly pay: number;
  readonly ara: number;
  readonly sutun: number;
  readonly adet: number;
}

/** Pod başına koltuğun bağlanacağı düğüm: sütun 0'da batı şeridi, diğerlerinde soldaki sütun arası geçit. */
export function podYollari(graf: GrafKurucu, kapi: string, kapiZ: number, iz: PodIzgarasi): string[] {
  const seritX = iz.x0 + iz.pay / 2;
  const serit = new Map<number, string>();
  const seritDugumu = (z: number): string => {
    const zr = yuvarla(z);
    const var_ = serit.get(zr);
    if (var_ !== undefined) return var_;
    const d = graf.dugum(`pod-yol:serit:${zr}`, 'sira', seritX, zr);
    serit.set(zr, d);
    return d;
  };
  graf.kenar(kapi, seritDugumu(kapiZ));
  const baglanti: string[] = [];
  for (let r = 0; r * iz.sutun < iz.adet; r++) {
    const pz0 = iz.z0 + iz.pay + r * (POD_DERINLIK + iz.ara);
    const merkezZ = pz0 + POD_DERINLIK / 2;
    // Satırın kuzeyindeki boşluk: ilk satırda bölge payı, sonrakilerde iki satır arası.
    const gecitZ = pz0 - (r === 0 ? iz.pay : iz.ara) / 2;
    baglanti.push(seritDugumu(merkezZ));
    let onceki = seritDugumu(gecitZ);
    for (let c = 1; c < iz.sutun && r * iz.sutun + c < iz.adet; c++) {
      const gx = iz.x0 + iz.pay + c * (POD_GENISLIK + iz.ara) - iz.ara / 2;
      const ust = graf.dugum(`pod-yol:${r}:${c}:gecit`, 'sira', gx, gecitZ);
      graf.kenar(onceki, ust);
      const yan = graf.dugum(`pod-yol:${r}:${c}`, 'sira', gx, merkezZ);
      graf.kenar(ust, yan);
      baglanti.push(yan);
      onceki = ust;
    }
  }
  // Batı şeridi kuzeyden güneye zincirlenir.
  const sirali = [...serit.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sirali.length; i++) {
    const a = sirali[i - 1];
    const b = sirali[i];
    if (a && b) graf.kenar(a[1], b[1]);
  }
  return baglanti;
}

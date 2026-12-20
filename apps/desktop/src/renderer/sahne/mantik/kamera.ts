// Kamera ön ayarları (plan §12.8, v4 §26.5): kadraj ve en uzak mesafe yerleşimin sınır kutusundan.
import type { Dikdortgen, Yerlesim } from '@ofis/yerlesim';
import { KAMERA_FOV } from './sabitler.js';

/** 'ana' tüm bina, 'ortak' doğu kenardaki ortak alan bloğu (kare düzen). */
export type OnAyar = 'ana' | 'ortak' | `kanat:${string}`;

export interface Kadraj {
  readonly hedef: readonly [number, number, number];
  readonly konum: readonly [number, number, number];
  readonly mesafe: number;
}

/** İzometrik his: ~55° kutup, hafif döndürülmüş azimut. */
export const VARSAYILAN_KUTUP = (55 * Math.PI) / 180;
export const VARSAYILAN_AZIMUT = (-20 * Math.PI) / 180;
const EN_YAKIN = 4;

/** Dikdörtgeni görünür alana sığdıran kamera; `aspect` görünür alanın en/boy oranı. */
export function kadrajHesapla(
  s: Dikdortgen,
  aspect: number,
  fovDerece = KAMERA_FOV,
  kutup = VARSAYILAN_KUTUP,
  azimut = VARSAYILAN_AZIMUT,
): Kadraj {
  const cx = (s.x0 + s.x1) / 2;
  const cz = (s.z0 + s.z1) / 2;
  const yaricap = 0.5 * Math.hypot(s.x1 - s.x0, s.z1 - s.z0) + 1;
  const dikey = (fovDerece * Math.PI) / 360;
  const yatay = Math.atan(Math.tan(dikey) * Math.max(0.2, aspect));
  const mesafe = Math.max(EN_YAKIN, yaricap / Math.sin(Math.min(dikey, yatay)));
  const yatayBilesen = mesafe * Math.sin(kutup);
  return {
    hedef: [cx, 0, cz],
    konum: [cx + yatayBilesen * Math.sin(azimut), mesafe * Math.cos(kutup), cz + yatayBilesen * Math.cos(azimut)],
    mesafe,
  };
}

export function onAyarSiniri(y: Yerlesim, onAyar: OnAyar): Dikdortgen {
  if (onAyar === 'ana') return y.sinirlar.ana;
  if (onAyar === 'ortak') return y.sinirlar.yan;
  const id = onAyar.slice('kanat:'.length);
  return y.kanatlar.find((k) => k.id === id || k.kurumId === id)?.sinir ?? y.sinirlar.ana;
}

export function onAyarKadraji(y: Yerlesim, onAyar: OnAyar, aspect: number): Kadraj {
  return kadrajHesapla(onAyarSiniri(y, onAyar), aspect);
}

/** En uzak mesafe sabit değil: binanın tamamı rahatça sığacak kadar. */
export function enUzakMesafe(y: Yerlesim, aspect: number): number {
  return kadrajHesapla(y.sinirlar.ana, aspect).mesafe * 1.3;
}

/**
 * Sağ panel için görüş kaydırması (CameraControls.setFocalOffset): sahnenin ortası panelin
 * kapatmadığı alanın ortasına gelsin diye kamera yerel x'te kaydırılır (dünya birimi).
 */
export function odakKaydirmasi(panelPx: number, yukseklikPx: number, mesafe: number, fovDerece = KAMERA_FOV): number {
  if (panelPx <= 0 || yukseklikPx <= 0) return 0;
  const birimPiksel = (2 * mesafe * Math.tan((fovDerece * Math.PI) / 360)) / yukseklikPx;
  return (panelPx / 2) * birimPiksel;
}

/** Tanıtım turu kartının alt kenarı (sahne.css `.sahne-tur-karti`: top 214 px + kart yüksekliği + boşluk). */
export const TUR_KARTI_PAYI_PX = 340;

/**
 * Sağ panel ve üst şerit (tanıtım turu kartı, P3) ayrılarak kadraj: dikdörtgen kalan alana sığar. Kamera tam pencere
 * yüksekliğini görür; dikey görüş açısı kalan yüksekliğe daraltılarak mesafe bulunur, odak [x, y] dünya biriminde.
 */
export function payliKadraj(
  s: Dikdortgen, genislikPx: number, yukseklikPx: number, panelPx: number, ustPayPx: number,
): { readonly kadraj: Kadraj; readonly odak: readonly [number, number] } {
  const w = Math.max(1, genislikPx - panelPx);
  const pay = Math.max(0, Math.min(ustPayPx, yukseklikPx / 2));
  const h = Math.max(1, yukseklikPx - pay);
  const yarim = (KAMERA_FOV * Math.PI) / 360;
  const fov = pay === 0 ? KAMERA_FOV : (360 / Math.PI) * Math.atan(Math.tan(yarim) * (h / yukseklikPx));
  const kadraj = kadrajHesapla(s, w / h, fov);
  return { kadraj, odak: [odakKaydirmasi(panelPx, yukseklikPx, kadraj.mesafe), odakKaydirmasi(pay, yukseklikPx, kadraj.mesafe)] };
}

/** Hedef noktayı içeren kanat; hiçbiri içermiyorsa en yakını (ortak alan bloğundaysa null). */
export function hedefKanadi(y: Yerlesim, x: number, z: number): string | null {
  const yan = y.sinirlar.yan;
  if (x >= yan.x0 && x <= yan.x1 && z >= yan.z0 && z <= yan.z1) return null;
  let enIyi: string | null = null;
  let enAz = Infinity;
  for (const k of y.kanatlar) {
    const dx = Math.max(k.sinir.x0 - x, 0, x - k.sinir.x1);
    const dz = Math.max(k.sinir.z0 - z, 0, z - k.sinir.z1);
    const d = Math.hypot(dx, dz);
    if (d < enAz) {
      enAz = d;
      enIyi = k.id;
    }
  }
  return enIyi;
}

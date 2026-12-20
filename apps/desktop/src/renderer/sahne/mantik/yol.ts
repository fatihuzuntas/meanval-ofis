// Yürüyüş yolu ve yol üzerinde konum (plan §12.2 navGraph). Three'siz.
import { yolBul, yurumeSuresiMs } from '@ofis/yerlesim';
import type { Komsuluk, Nokta, Yer, Yerlesim } from '@ofis/yerlesim';
import type { ProjeYasami, YuruHedefi } from '@ofis/sahne-model';
import { kimlikHash } from './renk.js';

/** Taşınma hızı (plan §12.4: 3 m/s). */
export const TASINMA_HIZI = 3;

/** Karakterin yeri: oturduğu yer; yoksa (arşivdeki proje) kutusunun yeri. */
export function karakterYeri(y: Yerlesim, id: string): Yer | undefined {
  return y.yerler.find((r) => r.sahip === id) ?? y.yerler.find((r) => r.projeId === id);
}

function bolgeKapisi(y: Yerlesim, id: 'gecici' | 'salon' | 'arsiv'): string | undefined {
  return y.yanBina.bolgeler.find((b) => b.id === id)?.kapiDugumu;
}

/** Hedef düğüm: sahne-model'in süre hesabıyla aynı kural (teslim noktası ya da bölge girişi). */
export function hedefDugumu(y: Yerlesim, hedef: YuruHedefi, karakterId = ''): string | undefined {
  switch (hedef.tur) {
    case 'teslim': {
      const yer = y.yerler.find((r) => r.sahip === hedef.calisanId);
      if (!yer) return undefined;
      return y.odalar.find((o) => o.id === yer.bolge)?.teslimDugumu ?? yer.dugum;
    }
    case 'arsiv-kapisi':
      return bolgeKapisi(y, 'arsiv');
    case 'kahve':
      return bolgeKapisi(y, 'salon');
    case 'koltuk':
      return y.yerler.find((r) => r.sahip === karakterId)?.dugum;
    case 'yer': {
      if (hedef.yasam === 'gecici') return bolgeKapisi(y, 'gecici');
      if (hedef.yasam === 'beklemede') return bolgeKapisi(y, 'salon');
      if (hedef.yasam === 'arsiv') return bolgeKapisi(y, 'arsiv');
      const kurum = y.yerler.find((r) => r.projeId === hedef.projeId)?.kurumId;
      return y.kanatlar.find((k) => k.kurumId === kurum)?.girisDugumu ?? y.kanatlar[0]?.girisDugumu;
    }
  }
}

/** Limitte kahve köşesinde durulacak nokta: tezgâhın önünde, karaktere göre hafif kaydırılmış (M12). */
export function kahveNoktasi(y: Yerlesim, karakterId: string): Nokta & { readonly yon: number } {
  const kk = y.yanBina.kahveKosesi;
  const h = kimlikHash(karakterId);
  return { x: kk.x + ((h % 5) - 2) * 0.45, z: kk.z + 1.2 + ((h >>> 4) % 3) * 0.45, yon: Math.PI };
}

/** Karakterin yerinden hedefe nokta dizisi; yol yoksa null. */
export function yuruyusYolu(y: Yerlesim, karakterId: string, hedef: YuruHedefi, komsuluk?: Komsuluk): Nokta[] | null {
  const yer = karakterYeri(y, karakterId);
  const salon = bolgeKapisi(y, 'salon');
  // Kahveden dönüş: tezgâh önünden salon kapısına, oradan navGraph ile koltuğa.
  const a = hedef.tur === 'koltuk' ? salon : yer?.dugum;
  const b = hedefDugumu(y, hedef, karakterId);
  if (!yer || a === undefined || b === undefined) return null;
  const yol = yolBul(y.navGraph, a, b, komsuluk);
  if (!yol) return null;
  if (hedef.tur === 'koltuk') return [kahveNoktasi(y, karakterId), ...yol.noktalar, { x: yer.x, z: yer.z }];
  const ilk = yol.noktalar[0];
  // Arşivden çıkan karakter arşiv kapısından görünür (kutunun içinden değil); kart gibi düğümsüz yerde
  // başlangıç yerin kendisidir.
  const bas = yer.tur !== 'raf-kutu' && ilk !== undefined && (ilk.x !== yer.x || ilk.z !== yer.z) ? [{ x: yer.x, z: yer.z }] : [];
  const son = hedef.tur === 'kahve' ? [kahveNoktasi(y, karakterId)] : [];
  return [...bas, ...yol.noktalar, ...son];
}

/** Yeni yerleşimde taşınan karakterin bölge/kanat giriş düğümü (M7: girişten koltuğa/kanepesine yürüyüş). */
export function bolgeGirisDugumu(y: Yerlesim, karakterId: string, yasam: Exclude<ProjeYasami, 'arsiv'>): string | undefined {
  if (yasam === 'gecici') return bolgeKapisi(y, 'gecici');
  if (yasam === 'beklemede') return bolgeKapisi(y, 'salon');
  const yer = karakterYeri(y, karakterId);
  return y.kanatlar.find((k) => k.id === yer?.kanatId)?.girisDugumu
    ?? y.kanatlar.find((k) => k.kurumId === yer?.kurumId)?.girisDugumu
    ?? y.kanatlar[0]?.girisDugumu;
}

/** Taşınma 2. aşama: yeni yerleşimde bölge girişinden koltuğa/kanepesine yalnız navGraph yolu ve süresi. */
export function yerlesmeYolu(
  y: Yerlesim, karakterId: string, yasam: Exclude<ProjeYasami, 'arsiv'>, komsuluk?: Komsuluk,
): { readonly noktalar: readonly Nokta[]; readonly sureMs: number } | null {
  const yer = karakterYeri(y, karakterId);
  if (!yer || yer.tur === 'raf-kutu' || yer.tur === 'kart') return null;
  const a = bolgeGirisDugumu(y, karakterId, yasam);
  if (a === undefined || a === yer.dugum) return null;
  const yol = yolBul(y.navGraph, a, yer.dugum, komsuluk);
  if (!yol || yol.noktalar.length < 2) return null;
  return { noktalar: yol.noktalar, sureMs: Math.max(1, yurumeSuresiMs(yol, TASINMA_HIZI)) };
}

export interface YolKonumu {
  readonly x: number;
  readonly z: number;
  /** Bakış yönü (0 = +z). */
  readonly yon: number;
}

/** Yol boyunca `oran` (0-1) konumu; uzunluğa göre doğrusal. */
export function yolNoktasi(noktalar: readonly Nokta[], oran: number): YolKonumu {
  const ilk = noktalar[0];
  if (ilk === undefined) return { x: 0, z: 0, yon: 0 };
  if (noktalar.length === 1) return { x: ilk.x, z: ilk.z, yon: 0 };
  const parcalar: number[] = [];
  let toplam = 0;
  for (let i = 1; i < noktalar.length; i++) {
    const a = noktalar[i - 1] ?? ilk;
    const b = noktalar[i] ?? ilk;
    const u = Math.hypot(b.x - a.x, b.z - a.z);
    parcalar.push(u);
    toplam += u;
  }
  let kalan = Math.min(1, Math.max(0, oran)) * toplam;
  for (let i = 1; i < noktalar.length; i++) {
    const a = noktalar[i - 1] ?? ilk;
    const b = noktalar[i] ?? ilk;
    const u = parcalar[i - 1] ?? 0;
    const yon = Math.atan2(b.x - a.x, b.z - a.z);
    if (kalan <= u || i === noktalar.length - 1) {
      const k = u === 0 ? 1 : Math.min(1, kalan / u);
      if (k >= 1 - 1e-9) return { x: b.x, z: b.z, yon };
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yon };
    }
    kalan -= u;
  }
  return { x: ilk.x, z: ilk.z, yon: 0 };
}

/** Gidip dönen yürüyüş (GM teslimi): ilk yarı ileri, ikinci yarı geri. */
export function gidisDonusOrani(oran: number): { readonly ileri: number; readonly donuyor: boolean } {
  const o = Math.min(1, Math.max(0, oran));
  return o <= 0.5 ? { ileri: o * 2, donuyor: false } : { ileri: (1 - o) * 2, donuyor: true };
}

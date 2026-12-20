// Yerleşim geçişi (plan §12.2): odalar 0,6 sn'de genişler/daralır, pod duvarları 0,8 sn'de yükselir/iner.
// Geçiş boyunca eski ve yeni yerleşimin birleşimi çizilir; yapı (oda, kapı, yer) kimlikleri sabit kaldığı
// için örnek sırası kare kare değişmez, yalnız sayılar ara değerlenir. Three'siz, saf.
import type { Dikdortgen, Kanat, Kapi, Oda, Pod, Tabela, Yer, Yerlesim } from '@ofis/yerlesim';

export const ODA_GECIS_MS = 600;
export const POD_GECIS_MS = 800;

export interface AraYerlesim {
  readonly yerlesim: Yerlesim;
  /** Pod kimliği → duvar yükseklik oranı (0 yerde, 1 tam). Listede olmayan pod tam boydur. */
  readonly podOlcek: ReadonlyMap<string, number>;
}

/** Yumuşak geçiş eğrisi (0→1, uçlarda hız sıfır). */
export function yumusat(t: number): number {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
}

const ara = (a: number, b: number, t: number): number => a + (b - a) * t;

function araDikdortgen(a: Dikdortgen, b: Dikdortgen, t: number): Dikdortgen {
  return { x0: ara(a.x0, b.x0, t), z0: ara(a.z0, b.z0, t), x1: ara(a.x1, b.x1, t), z1: ara(a.z1, b.z1, t) };
}

/** Doğu-batı ekseninde merkeze çökmüş dikdörtgen (yeni oda buradan açılır, kalkan oda buraya kapanır). */
function cokmus(s: Dikdortgen): Dikdortgen {
  const cx = (s.x0 + s.x1) / 2;
  return { x0: cx, z0: s.z0, x1: cx, z1: s.z1 };
}

/** Kimliğe göre birleşim: önce yeni sıra (bulma işlemleri yeni kaydı görür), sonra yalnız eskide olanlar. */
function birlestir<T extends { readonly id: string }>(
  eski: readonly T[], yeni: readonly T[], ortak: (a: T, b: T) => T, giden: (a: T) => T, gelen: (b: T) => T,
): T[] {
  const eskiler = new Map(eski.map((e) => [e.id, e]));
  const yeniIdler = new Set(yeni.map((e) => e.id));
  const sonuc = yeni.map((b) => {
    const a = eskiler.get(b.id);
    return a === undefined ? gelen(b) : ortak(a, b);
  });
  for (const a of eski) if (!yeniIdler.has(a.id)) sonuc.push(giden(a));
  return sonuc;
}

/** İki yerleşim aynı mı (geçiş gerekmez)? Yalnız çizimi etkileyen ölçüler karşılaştırılır. */
export function gecisGerekirMi(eski: Yerlesim, yeni: Yerlesim): boolean {
  const imza = (y: Yerlesim): string => JSON.stringify([
    y.odalar.map((o) => [o.id, o.sinir]), y.yanBina.podlar.map((p) => p.id), y.sinirlar,
  ]);
  return imza(eski) !== imza(yeni);
}

/**
 * `tOda` (0-1) oda/kapı/yer ilerlemesi, `tPod` (0-1) pod duvar ilerlemesi. Dönen yerleşim navGraph ve
 * bölge listeleri için yeni yerleşimi kullanır: yol bulma her zaman hedef yerleşim üzerindedir.
 */
export function yerlesimAra(eski: Yerlesim, yeni: Yerlesim, tOda: number, tPod: number): AraYerlesim {
  const t = yumusat(tOda);
  const odalar = birlestir<Oda>(
    eski.odalar, yeni.odalar,
    (a, b) => ({ ...b, sinir: araDikdortgen(a.sinir, b.sinir, t), masa: araDikdortgen(a.masa, b.masa, t) }),
    (a) => ({ ...a, sinir: araDikdortgen(a.sinir, cokmus(a.sinir), t), masa: araDikdortgen(a.masa, cokmus(a.masa), t) }),
    (b) => ({ ...b, sinir: araDikdortgen(cokmus(b.sinir), b.sinir, t), masa: araDikdortgen(cokmus(b.masa), b.masa, t) }),
  );
  const nokta = <T extends { readonly x: number; readonly z: number }>(a: T, b: T): T => ({ ...b, x: ara(a.x, b.x, t), z: ara(a.z, b.z, t) });
  const ayni = <T>(a: T): T => a;
  const yerler = birlestir<Yer>(eski.yerler, yeni.yerler, nokta, ayni, ayni);
  const kapilar = birlestir<Kapi>(eski.kapilar, yeni.kapilar, nokta, ayni, ayni);
  const tabelalar = birlestir<Tabela>(eski.tabelalar, yeni.tabelalar, nokta, ayni, ayni);
  const kanatlar = birlestir<Kanat>(eski.kanatlar, yeni.kanatlar, (a, b) => ({ ...b, sinir: araDikdortgen(a.sinir, b.sinir, t) }), ayni, ayni);
  const podOlcek = new Map<string, number>();
  const p = yumusat(tPod);
  const podlar = birlestir<Pod>(eski.yanBina.podlar, yeni.yanBina.podlar, (a, b) => ({ ...b, sinir: araDikdortgen(a.sinir, b.sinir, t) }), (a) => {
    podOlcek.set(a.id, 1 - p);
    return a;
  }, (b) => {
    podOlcek.set(b.id, p);
    return b;
  });
  const s = (k: 'ana' | 'yan'): Dikdortgen => araDikdortgen(eski.sinirlar[k], yeni.sinirlar[k], t);
  return {
    yerlesim: {
      ...yeni, odalar, yerler, kapilar, tabelalar, kanatlar,
      yanBina: { ...yeni.yanBina, podlar },
      binalar: birlestir(eski.binalar, yeni.binalar, (a, b) => ({ ...b, sinir: araDikdortgen(a.sinir, b.sinir, t) }), ayni, ayni),
      sinirlar: { ana: s('ana'), yan: s('yan') },
    },
    podOlcek,
  };
}

/** Geçiş süresi: pod kurulup kaldırılıyorsa 0,8 sn, yalnız odalar değişiyorsa 0,6 sn. */
export function gecisSuresi(eski: Yerlesim, yeni: Yerlesim): number {
  const a = eski.yanBina.podlar.map((p) => p.id).join('|');
  const b = yeni.yanBina.podlar.map((p) => p.id).join('|');
  return a === b ? ODA_GECIS_MS : POD_GECIS_MS;
}

/** Süren bir geçiş: başlangıç gerçek saniyeden, bitince null döner (çağıran son yerleşimi kurar). */
export class YerlesimGecisi {
  readonly sureMs: number;
  #podOlcek: ReadonlyMap<string, number>;

  constructor(readonly eski: Yerlesim, readonly yeni: Yerlesim, readonly bas: number) {
    this.sureMs = gecisSuresi(eski, yeni);
    this.#podOlcek = yerlesimAra(eski, yeni, 0, 0).podOlcek;
  }

  /** Pod duvar oranı (listede olmayan pod 1). */
  podOlcegi(id: string): number {
    return this.#podOlcek.get(id) ?? 1;
  }

  /** `saniye` anındaki ara yerleşim; süre dolduysa null. */
  ara(saniye: number): AraYerlesim | null {
    const gecen = (saniye - this.bas) * 1000;
    if (gecen >= this.sureMs) return null;
    const a = yerlesimAra(this.eski, this.yeni, gecen / ODA_GECIS_MS, gecen / POD_GECIS_MS);
    this.#podOlcek = a.podOlcek;
    return a;
  }
}

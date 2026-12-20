// Tanıtım turu (plan §12.8, M12): GM → odalar → geçit → Geçici Ofis → Bekleme Salonu → Arşiv; her durakta
// tek cümlelik kart, Esc keser. Duraklar yerleşimden; kayıt modunda kurum/proje adı taşımaz. Three'siz.
import type { Dikdortgen, Yerlesim } from '@ofis/yerlesim';
import type { Adlar } from './adlar.js';

export interface TurDuragi {
  readonly id: string;
  readonly baslik: string;
  readonly cumle: string;
  readonly sinir: Dikdortgen;
}

/** Durak başına süre (gerçek zaman). */
export const DURAK_MS = 4500;

function genislet(s: Dikdortgen, pay: number): Dikdortgen {
  return { x0: s.x0 - pay, z0: s.z0 - pay, x1: s.x1 + pay, z1: s.z1 + pay };
}

/** Patron Odası'nda çalışan oturmaz (patron ayrı çizilir); boş oda "0 kişi" demez. */
function odaCumlesi(patron: boolean, oturan: number): string {
  if (patron) return 'Patronun odası; isim tabelasının altındaki ana masada oturur, gelen işler buradan yönlendirilir.';
  if (oturan === 0) return 'Şu an burada oturan yok; aktif projelerin sorumluları rollerin yanında çalışır.';
  return `${oturan} kişi oturuyor; aktif projelerin sorumluları rollerin yanında çalışır.`;
}

export function turDuraklari(y: Yerlesim, adlar: Adlar): TurDuragi[] {
  const duraklar: TurDuragi[] = [];
  const gm = y.odalar.find((o) => o.gm);
  if (gm) {
    duraklar.push({ id: 'gm', baslik: 'Genel müdür', cumle: 'Gelen işi planlar, ekibe yürüyerek teslim eder.', sinir: genislet(gm.sinir, 2) });
  }
  // Tüm odalar sırayla (M12 kabul 1: tur tüm durakları dolaşır; bulgu d8: adım atlaması oda kaçırıyordu).
  for (const o of y.odalar) {
    if (o.gm) continue;
    const ad = adlar.oda(o.id) ?? 'Oda';
    duraklar.push({ id: `oda:${o.id}`, baslik: ad, cumle: odaCumlesi(o.patron, o.oturanlar.length), sinir: genislet(o.sinir, 2) });
  }
  const yan = y.sinirlar.yan;
  duraklar.push({
    id: 'ortak-koridor', baslik: 'Ortak koridor',
    cumle: "Kanat koridorlarını Geçici Ofis, Bekleme Salonu ve Arşiv'e bağlar; taşınan projeler buradan yürür.",
    sinir: { x0: yan.x0 - 2, z0: yan.z0, x1: yan.x0 + 4.4, z1: yan.z1 },
  });
  const metin: Readonly<Record<string, string>> = {
    gecici: 'Geçici projeler için pod kurulur; proje ayrılınca pod kaldırılır.',
    salon: 'Beklemedeki projelerin sorumluları kanepede bekler; kahve köşesi buradadır.',
    arsiv: 'Arşivdeki her proje rafta etiketli bir dosya kutusudur.',
  };
  for (const id of ['gecici', 'salon', 'arsiv'] as const) {
    const b = y.yanBina.bolgeler.find((r) => r.id === id);
    if (b) duraklar.push({ id: `bolge:${id}`, baslik: b.ad, cumle: metin[id] ?? '', sinir: genislet(b.sinir, 1) });
  }
  return duraklar;
}

/** Tur saati: `ilerlet` gerçek ms alır; durak değişince yeni indeksi döner. */
export class TurOynatici {
  readonly duraklar: readonly TurDuragi[];
  #gecen = 0;
  #kesildi = false;

  constructor(duraklar: readonly TurDuragi[], readonly durakMs = DURAK_MS) {
    this.duraklar = duraklar;
  }

  get indeks(): number {
    return Math.min(this.duraklar.length - 1, Math.floor(this.#gecen / this.durakMs));
  }

  get durak(): TurDuragi | undefined {
    return this.bitti ? undefined : this.duraklar[this.indeks];
  }

  get bitti(): boolean {
    return this.#kesildi || this.#gecen >= this.duraklar.length * this.durakMs;
  }

  get kesildi(): boolean {
    return this.#kesildi;
  }

  /** Durak değiştiyse yeni indeks, değilse null. */
  ilerlet(ms: number): number | null {
    if (this.bitti) return null;
    const once = this.indeks;
    this.#gecen += Math.max(0, ms);
    if (this.bitti) return null;
    return this.indeks !== once ? this.indeks : null;
  }

  /** Esc: tur yerinde kesilir. */
  kes(): void {
    this.#kesildi = true;
  }
}

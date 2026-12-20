// Gündüz/akşam ışık ön ayarları (plan §12.3): yarım küre + tek yönlü güneş; akşamda alçak sıcak güneş,
// lacivert ortam, ışıklı ekran ve lambalar, gölgesiz en çok 4 nokta ışık. Post-processing yok. Three'siz.

export type IsikKipi = 'gunduz' | 'aksam';

export interface IsikAyari {
  readonly gok: number;
  readonly yer: number;
  readonly yarimKure: number;
  readonly gunesRenk: number;
  readonly gunes: number;
  /** Güneş yönü (birim değil; kampüs yarıçapıyla ölçeklenir): x doğu, y yukarı, z güney. */
  readonly gunesYon: readonly [number, number, number];
  readonly noktaIsik: number;
  readonly noktaRenk: number;
  readonly lambaRenk: string;
  /** Sahne katmanının arka planı (CSS). */
  readonly arkaPlan: string;
}

/** Nokta ışık üst sınırı (plan §12.3). */
export const NOKTA_ISIK_SAYISI = 4;

export const ISIK: Readonly<Record<IsikKipi, IsikAyari>> = {
  gunduz: {
    gok: 0xf3f6ff, yer: 0x8a7a66, yarimKure: 1.6, gunesRenk: 0xfff1dc, gunes: 2.2, gunesYon: [-0.5, 1.2, 0.7],
    noktaIsik: 0, noktaRenk: 0xffc77a, lambaRenk: '#d9d4c8', arkaPlan: '#1a1d22',
  },
  aksam: {
    gok: 0x4a5a8c, yer: 0x232338, yarimKure: 1.15, gunesRenk: 0xffa766, gunes: 1.5, gunesYon: [-1.1, 0.42, 0.35],
    noktaIsik: 8, noktaRenk: 0xffc77a, lambaRenk: '#ffe3a8', arkaPlan: '#0e1222',
  },
};

/** Akşam penceresi (yerel saat, dakika): 18:30'dan ertesi 07:00'ye. */
export const AKSAM_BASLA_DK = 18 * 60 + 30;
export const AKSAM_BITIS_DK = 7 * 60;

/** Saf: verilen yerel saat akşam penceresinde mi. */
export function saattenAksam(d: Date): boolean {
  const dk = d.getHours() * 60 + d.getMinutes();
  return dk >= AKSAM_BASLA_DK || dk < AKSAM_BITIS_DK;
}

/** Nokta ışık konumları: en çok 4, birbirinden en uzak olanlar (açgözlü seçim; deterministik). */
export function isikNoktalariSec<T extends { readonly x: number; readonly z: number }>(adaylar: readonly T[], n = NOKTA_ISIK_SAYISI): T[] {
  const ilk = adaylar[0];
  if (ilk === undefined) return [];
  const secilen: T[] = [ilk];
  while (secilen.length < Math.min(n, adaylar.length)) {
    let enIyi: T | undefined;
    let enUzak = -1;
    for (const a of adaylar) {
      if (secilen.includes(a)) continue;
      const d = Math.min(...secilen.map((s) => Math.hypot(s.x - a.x, s.z - a.z)));
      if (d > enUzak) {
        enUzak = d;
        enIyi = a;
      }
    }
    if (enIyi === undefined) break;
    secilen.push(enIyi);
  }
  return secilen;
}

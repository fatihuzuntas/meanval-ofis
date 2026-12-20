// Poz → parça açıları (plan §12.4: iskelet yok, sinüs tabanlı). Three'siz; açı birimi radyan.
import type { Poz } from '@ofis/sahne-model';
import { OTURMA_YUKSEKLIK } from './sabitler.js';

export const BACAK_BOY = 0.82;
export const AYAKTA_KALCA = BACAK_BOY + 0.03;

export interface PozParam {
  readonly oturuyor: boolean;
  /** Kalça yüksekliği (m). */
  readonly kalcaY: number;
  /** Gövdenin öne eğimi; pozitif öne. */
  readonly govdeEgim: number;
  readonly basEgim: number;
  readonly basDonus: number;
  /** Omuz açısı: 0 aşağı sarkık, π/2 tam öne, π yukarı. */
  readonly kolSol: number;
  readonly kolSag: number;
  /** Kalça açısı: 0 dik, π/2 tam öne (oturur). */
  readonly bacakSol: number;
  readonly bacakSag: number;
  /** Gövde boy ölçeği (nefes). */
  readonly nefes: number;
  readonly kutu: boolean;
}

const OTUR_BACAK = 1.5;

function oturan(p: Partial<PozParam>): PozParam {
  return {
    oturuyor: true, kalcaY: OTURMA_YUKSEKLIK, govdeEgim: 0.08, basEgim: 0, basDonus: 0,
    kolSol: 0.9, kolSag: 0.9, bacakSol: OTUR_BACAK, bacakSag: OTUR_BACAK, nefes: 1, kutu: false, ...p,
  };
}

function yuruyen(t: number, kutu: boolean): PozParam {
  const s = Math.sin(t * 8);
  return {
    oturuyor: false, kalcaY: AYAKTA_KALCA + Math.abs(Math.cos(t * 8)) * 0.03, govdeEgim: kutu ? 0.05 : 0.03,
    basEgim: 0, basDonus: 0,
    kolSol: kutu ? 1.3 : 0.4 * s, kolSag: kutu ? 1.3 : -0.4 * s,
    bacakSol: -0.5 * s, bacakSag: 0.5 * s, nefes: 1, kutu,
  };
}

/** `t` saniye, `faz` karaktere özgü kaydırma. Saf: aynı girdi aynı pozu verir. */
export function pozParametreleri(poz: Poz, t: number, faz = 0): PozParam {
  const tt = t + faz;
  const nefes = 1 + 0.015 * Math.sin(tt * 1.6);
  switch (poz) {
    case 'oturur-nefes':
      return oturan({ nefes });
    case 'oturur':
      return oturan({ nefes: 1 + 0.008 * Math.sin(tt * 1.6) });
    case 'ekrana-egilir':
      return oturan({ govdeEgim: 0.28, kolSol: 1.15, kolSag: 1.15, nefes });
    case 'ekran-tarar':
      return oturan({ govdeEgim: 0.2, basDonus: Math.sin(tt * 0.9) * 0.35, kolSol: 1.05, kolSag: 1.05, nefes });
    case 'klavye-hizli':
      return oturan({ govdeEgim: 0.18, kolSol: 1.2 + 0.08 * Math.sin(tt * 18), kolSag: 1.2 + 0.08 * Math.sin(tt * 18 + 1.7), nefes });
    case 'klavye-duraklamali': {
      const yaziyor = Math.sin(tt * 1.3) > -0.2 ? 1 : 0;
      return oturan({ govdeEgim: 0.16, kolSol: 1.2 + yaziyor * 0.07 * Math.sin(tt * 16), kolSag: 1.2 + yaziyor * 0.07 * Math.sin(tt * 16 + 1.3), nefes });
    }
    case 'el-cenede':
      return oturan({ govdeEgim: 0.12, basEgim: 0.12, kolSol: 1.0, kolSag: 2.45, nefes });
    case 'el-havada':
      return oturan({ kalcaY: OTURMA_YUKSEKLIK + 0.12, govdeEgim: -0.04, kolSol: 0.6, kolSag: 2.9 + 0.12 * Math.sin(tt * 6), nefes });
    case 'yaslanir':
      return oturan({ govdeEgim: -0.28, basEgim: -0.1, kolSol: 0.3, kolSag: 0.3, nefes });
    case 'yari-kalkar':
      return oturan({ kalcaY: OTURMA_YUKSEKLIK + 0.2, govdeEgim: 0.3, bacakSol: 1.0, bacakSag: 1.0, kolSol: 0.5, kolSag: 2.6 + 0.3 * Math.sin(tt * 7) });
    case 'gerinir':
      return oturan({ govdeEgim: -0.15, kolSol: 2.95, kolSag: 2.95, nefes });
    case 'bas-egik':
      return oturan({ govdeEgim: 0.18, basEgim: 0.5, kolSol: 0.6, kolSag: 0.6, nefes: 1 + 0.006 * Math.sin(tt) });
    case 'kanepe-kahve': {
      // Ara sıra kahve yudumu: keskin tepe yaparak seyrek kalkan sağ kol.
      const yudum = Math.max(0, Math.sin(tt * 0.35)) ** 12;
      return oturan({ govdeEgim: -0.1, kolSol: 0.35, kolSag: 0.5 + 1.7 * yudum, basEgim: -0.1 * yudum, nefes: 1 + 0.012 * Math.sin(tt * 1.1) });
    }
    case 'kanepe-laptop':
      return oturan({ govdeEgim: 0.15, basEgim: 0.25, kolSol: 0.85, kolSag: 0.85, nefes });
    case 'ayakta-kahve': {
      // Limitte kahve köşesinde ayakta: sol el fincanla ara sıra ağza, hafif ağırlık aktarımı.
      const yudum = Math.max(0, Math.sin(tt * 0.5)) ** 8;
      return {
        oturuyor: false, kalcaY: AYAKTA_KALCA, govdeEgim: -0.02, basEgim: -0.12 * yudum, basDonus: 0.15 * Math.sin(tt * 0.3),
        kolSol: 0.9 + 1.2 * yudum, kolSag: 0.12, bacakSol: 0.04 * Math.sin(tt * 0.7), bacakSag: -0.04 * Math.sin(tt * 0.7), nefes, kutu: false,
      };
    }
    case 'ayakta-klavye':
      // Girişteki terminalde ayakta yazan ziyaretçi (M7): kollar önde, hafif klavye titreşimi.
      return {
        oturuyor: false, kalcaY: AYAKTA_KALCA, govdeEgim: 0.1, basEgim: 0.18, basDonus: 0,
        kolSol: 1.05 + 0.06 * Math.sin(tt * 15), kolSag: 1.05 + 0.06 * Math.sin(tt * 15 + 1.5), bacakSol: 0, bacakSag: 0, nefes, kutu: false,
      };
    case 'yuruyor':
      return yuruyen(tt, false);
    case 'kutu-tasir':
      return yuruyen(tt, true);
  }
}

/** Hareket gerektiren pozlar (nefes dışında sürekli kare ister). */
const DURGUN: ReadonlySet<Poz> = new Set(['oturur-nefes', 'oturur', 'bas-egik', 'kanepe-kahve', 'yaslanir', 'ayakta-kahve']);

export function pozHareketliMi(poz: Poz): boolean {
  return !DURGUN.has(poz);
}

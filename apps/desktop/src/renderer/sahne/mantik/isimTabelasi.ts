// İsim tabelası yeri (22 Kas 2026): Patron Odası'nın arka (kuzey dış) duvarında, patron koltuğunun üstünde. Three'siz.
// Yalnız konum; metin dom/doku.ts'te bir sabittir ve kayıt modunda doku hiç üretilmez. GM odasında tabela yok.
import { patronKoltugu } from '@ofis/yerlesim';
import type { Yerlesim } from '@ofis/yerlesim';
import { DUVAR_KALINLIK } from './sabitler.js';

/** Ölçü (m): en, boy, kalınlık. */
export const ISIM_TABELASI_OLCU = [2.2, 0.55, 0.04] as const;
/** Tabelanın arkasında pencere açılmayan duvar aralığının yarı genişliği. */
const DOLU_YARI = 1.4;

export interface IsimTabelasiYeri {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Kuzey cephesinde pencere açılmayan aralık. */
  readonly aralik: { readonly a: number; readonly b: number };
}

/** Patron odası satır 0'ın kuzeyindeyse arka duvarı binanın kuzey dış duvarıdır; değilse tabela yok. */
export function isimTabelasiYeri(y: Yerlesim): IsimTabelasiYeri | null {
  const ana = y.sinirlar.ana;
  const oda = y.odalar.find((o) => o.patron && o.taraf === 'kuzey' && Math.abs(o.sinir.z0 - ana.z0) < 0.01);
  if (!oda) return null;
  // Patron koltuğunun tam üstü (masa oda ortasında).
  const x = patronKoltugu(oda)?.x ?? (oda.sinir.x0 + oda.sinir.x1) / 2;
  return {
    x, y: 1.5, z: ana.z0 + DUVAR_KALINLIK / 2 + ISIM_TABELASI_OLCU[2] / 2 + 0.02,
    aralik: { a: x - DOLU_YARI, b: x + DOLU_YARI },
  };
}

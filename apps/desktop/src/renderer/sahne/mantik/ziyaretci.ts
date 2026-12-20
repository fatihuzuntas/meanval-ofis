// Girişteki ziyaretçi terminalleri (M7, plan §20.5): dış CLI kimliksiz bir ziyaretçi olarak ana binanın girişinde,
// ofis tabelasının iki yanındaki ayaklı terminallerde ayakta durur. Yerleşimden türetilir; three'siz.
import { ZIYARETCI_IDLERI } from '@ofis/sahne-model';
import type { Nokta, Yerlesim } from '@ofis/yerlesim';

/** Ayakta yazma yüksekliği (terminal tablası). */
export const TERMINAL_YUKSEKLIK = 1.02;

export interface ZiyaretciYeri extends Nokta {
  /** Ziyaretçi yuvası (karakter kimliği). */
  readonly id: string;
  /** Bakış yönü (0 = +z): terminale döner. */
  readonly yon: number;
  readonly terminal: Nokta;
}

/** Koridor ekseninin iki yanı: girişe en yakın iki güney, bir kuzey terminali (kapı açıklıklarından önce). */
const DUZEN: ReadonlyArray<{ readonly dx: number; readonly taraf: 1 | -1 }> = [
  { dx: 0.75, taraf: 1 }, { dx: 1.45, taraf: 1 }, { dx: 0.75, taraf: -1 },
];

export function ziyaretciYerleri(y: Yerlesim): ZiyaretciYeri[] {
  // Ofis tabelası satır 0 koridorunun başında (batı omurgası varsa onun hemen doğusunda).
  const tabela = y.tabelalar.find((t) => t.tur === 'ofis');
  const x0 = tabela?.x ?? y.sinirlar.ana.x0;
  const eksen = tabela?.z ?? 0;
  return ZIYARETCI_IDLERI.flatMap((id, i) => {
    const d = DUZEN[i];
    if (!d) return [];
    const x = x0 + d.dx;
    return [{ id, x, z: eksen + d.taraf * 0.72, yon: d.taraf === 1 ? 0 : Math.PI, terminal: { x, z: eksen + d.taraf * 1.18 } }];
  });
}

// Meanval "M" sembolü, satır içi SVG (CSP img-src'ye takılmaz). Kaynak: crm-vitrin/public/logo-sembol.png;
// koyu sütun koyu temada açılır (renkler kabuk.css .marka-logo, jetonlar --t-marka-*).
import type { ReactElement } from 'react';

/** Sembol çokgenleri; build/simge.svg ile aynı geometri (viewBox 180 360 1590 1220). */
export const LOGO_PARCALARI: ReadonlyArray<{ readonly sinif: 'a' | 'o' | 'k'; readonly noktalar: string }> = [
  { sinif: 'a', noktalar: '212,548 488,373 975,686 1458,373 1735,548 975,1048' },
  { sinif: 'o', noktalar: '1458,373 1735,548 1215,885' },
  { sinif: 'a', noktalar: '192,628 522,830 522,1360 192,1565' },
  { sinif: 'o', noktalar: '522,835 522,1360 194,1565' },
  { sinif: 'a', noktalar: '585,883 975,1115 975,1425 585,1175' },
  { sinif: 'o', noktalar: '975,1115 1360,883 1360,1175 975,1425' },
  { sinif: 'k', noktalar: '1425,830 1755,628 1755,1565 1425,1360' },
];

export function MeanvalLogosu(p: { readonly boyut?: number }): ReactElement {
  const b = p.boyut ?? 24;
  return (
    <svg className="marka-logo" width={b} height={Math.round((b * 1220) / 1590)} viewBox="180 360 1590 1220" aria-hidden="true" focusable="false">
      {LOGO_PARCALARI.map((c) => <polygon key={c.noktalar} className={c.sinif} points={c.noktalar} />)}
    </svg>
  );
}

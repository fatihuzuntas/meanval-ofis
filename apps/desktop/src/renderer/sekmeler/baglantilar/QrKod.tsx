// Eşleme QR kodu: uqr matrisi tek <path> olarak SVG'ye çizilir (canvas, img ve innerHTML yok).
// Zemin koyu temada da beyazdır; okutma için karşıtlık sabit kalır.
import { useMemo, useState } from 'react';
import { encode } from 'uqr';
import { QR } from './metinler.js';

export const QR_BOYUTU = 240;

/** Koyu modüller için tek path verisi; aynı metin her zaman aynı yolu üretir. */
export function qrYolu(metin: string): { boyut: number; yol: string } {
  const { size, data } = encode(metin, { ecc: 'M', border: 2 });
  let yol = '';
  data.forEach((satir, y) => {
    satir.forEach((koyu, x) => {
      if (koyu) yol += `M${x} ${y}h1v1h-1z`;
    });
  });
  return { boyut: size, yol };
}

export function QrKod({ metin }: { metin: string }) {
  const { boyut, yol } = useMemo(() => qrYolu(metin), [metin]);
  const [kopyalandi, setKopyalandi] = useState(false);
  const pano = typeof navigator === 'undefined' ? undefined : navigator.clipboard as Clipboard | undefined;
  return (
    <figure className="t-qr">
      <svg role="img" aria-label={QR.etiket} width={QR_BOYUTU} height={QR_BOYUTU}
        viewBox={`0 0 ${boyut} ${boyut}`} shapeRendering="crispEdges" focusable="false">
        <rect width={boyut} height={boyut} fill="#ffffff" />
        <path d={yol} fill="#000000" />
      </svg>
      <figcaption>
        <p className="t-meta">{QR.uyari}</p>
        {pano !== undefined && (
          <div className="satir-dugmeler">
            <button type="button" className="ikincil kucuk"
              onClick={() => void pano.writeText(metin).then(() => setKopyalandi(true), () => undefined)}>
              {QR.kopyala}
            </button>
            <span role="status" className="t-meta">{kopyalandi ? QR.kopyalandi : ''}</span>
          </div>
        )}
      </figcaption>
    </figure>
  );
}

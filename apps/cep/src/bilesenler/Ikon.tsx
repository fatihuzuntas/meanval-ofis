// Satır içi 16x16 çizgi ikonları (masaüstü tasarim/Ikon.tsx'ten türetildi; ağdan ikon yok).
import type { ReactElement } from 'react';

export type IkonAdi =
  | 'onay' | 'carpi' | 'ucgen' | 'dongu' | 'durdur' | 'soru' | 'saat' | 'sunucu' | 'kutu'
  | 'mesaj' | 'telefon' | 'anahtar' | 'takvim' | 'kalkan' | 'ok' | 'gunes' | 'gonder' | 'liste'
  | 'daha' | 'kilit' | 'zil' | 'klasor' | 'oynat' | 'kalp' | 'para' | 'bulut' | 'geri' | 'cop';

const YOLLAR: Readonly<Record<IkonAdi, ReactElement>> = {
  onay: <path d="M3 8.5l3.2 3.2L13 4.8" />,
  carpi: <path d="M4 4l8 8M12 4l-8 8" />,
  ucgen: <path d="M8 2.5l6 10.5H2L8 2.5zM8 6.8v3M8 11.6v.2" />,
  dongu: <path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" />,
  durdur: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  soru: <path d="M6 6.2a2 2 0 1 1 3 1.7c-.7.4-1 .8-1 1.6M8 12v.2" />,
  saat: <path d="M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 4.8V8l2.2 1.4" />,
  sunucu: <path d="M2.5 3h11v4h-11zM2.5 9h11v4h-11zM5 5v.2M5 11v.2" />,
  kutu: <path d="M8 2l5.5 3v6L8 14l-5.5-3V5L8 2zM2.5 5L8 8l5.5-3M8 8v6" />,
  mesaj: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />,
  telefon: <path d="M5 2h6v12H5zM7 12h2" />,
  anahtar: <path d="M5 6.5a2.5 2.5 0 1 0 .01 0zM7.5 8l6 4.5M11 10.3l1-1M12.5 11.5l1-1" />,
  takvim: <path d="M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3" />,
  kalkan: <path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4l5-2zM6 8l1.6 1.6L10.3 6.6" />,
  ok: <path d="M3 8h10M9 4l4 4-4 4" />,
  gunes: <path d="M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />,
  gonder: <path d="M2.5 8l11-5-4 11-2-4.5-5-1.5zM7.5 9.5L13.5 3" />,
  liste: <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4v.2M2.5 8v.2M2.5 12v.2" />,
  daha: <path d="M3.5 8v.2M8 8v.2M12.5 8v.2" />,
  kilit: <path d="M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2M8 10v1.5" />,
  zil: <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3l1-1zM6.5 14h3" />,
  klasor: <path d="M2 4.5h4.5l1.5 1.5H14v7H2z" />,
  oynat: <path d="M5 3.5l7.5 4.5L5 12.5z" />,
  kalp: <path d="M8 13.5S2.5 10 2.5 6.3A2.8 2.8 0 0 1 8 5a2.8 2.8 0 0 1 5.5 1.3C13.5 10 8 13.5 8 13.5z" />,
  para: <path d="M2.5 4.5h11v7h-11zM8 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM4.5 8v.2M11.5 8v.2" />,
  bulut: <path d="M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.6-.8 3.4 3.4 0 0 1 .2 6.8z" />,
  geri: <path d="M13 8H3M7 4L3 8l4 4" />,
  cop: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />,
};

export function Ikon(p: { ad: IkonAdi; boyut?: 14 | 16 | 20 | 24 }): ReactElement {
  const b = p.boyut ?? 16;
  return (
    <svg
      className="t-ikon"
      data-ikon={p.ad}
      width={b}
      height={b}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {YOLLAR[p.ad]}
    </svg>
  );
}

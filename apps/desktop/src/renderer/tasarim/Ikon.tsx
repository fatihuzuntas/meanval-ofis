// Satır içi 16x16 çizgi ikonları (ağdan ikon yok); süs olduğu için ekran okuyucudan gizli.
import type { ReactElement } from 'react';
import type { Ton } from './ton.js';

export type IkonAdi =
  | 'onay' | 'carpi' | 'ucgen' | 'dongu' | 'durdur' | 'soru' | 'saat' | 'sunucu' | 'kutu'
  | 'mesaj' | 'telefon' | 'anahtar' | 'takvim' | 'zincir' | 'kalkan' | 'vitrin' | 'fis' | 'ok' | 'cuzdan' | 'kisi';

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
  zincir: <path d="M7 9a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.7.7M9 7a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 7 12.5l.7-.7" />,
  kalkan: <path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4l5-2zM6 8l1.6 1.6L10.3 6.6" />,
  vitrin: <path d="M2.5 6l1-3.5h9l1 3.5M2.5 6h11v1a1.8 1.8 0 0 1-3.7 0 1.8 1.8 0 0 1-3.6 0 1.8 1.8 0 0 1-3.7 0zM3.5 8.5v5h9v-5" />,
  fis: <path d="M6 2.5v4M10 2.5v4M4.5 6.5h7v2a3.5 3.5 0 0 1-7 0zM8 12v2" />,
  cuzdan: <path d="M2.5 4.5h9a2 2 0 0 1 2 2v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 1.5 12V5A1.5 1.5 0 0 1 3 3.5h7.5M10.5 9.5h3M10.8 9.5v.2" />,
  kisi: <path d="M8 2.5a2.7 2.7 0 1 0 .01 0zM2.8 13.5c.4-2.4 2.5-4 5.2-4s4.8 1.6 5.2 4" />,
  ok: <path d="M3 8h10M9 4l4 4-4 4" />,
};

export function Ikon(p: { ad: IkonAdi; boyut?: 14 | 16 | 20 }): ReactElement {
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

export const TON_IKONU: Readonly<Record<Ton, IkonAdi>> = {
  iyi: 'onay',
  hata: 'carpi',
  uyari: 'ucgen',
  surec: 'dongu',
  durgun: 'durdur',
  bilinmiyor: 'soru',
};

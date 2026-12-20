// Durum tonları ve öncelik sırası.
export type Ton = 'hata' | 'uyari' | 'surec' | 'durgun' | 'bilinmiyor' | 'iyi';

export const TON_ONCELIGI: Readonly<Record<Ton, number>> = {
  hata: 0,
  uyari: 1,
  surec: 2,
  durgun: 3,
  bilinmiyor: 4,
  iyi: 5,
};

export const TONLAR: readonly Ton[] = ['hata', 'uyari', 'surec', 'durgun', 'bilinmiyor', 'iyi'];

/** En kötü (en küçük öncelikli) ton; boş liste bilinmiyor. */
export function enKotuTon(tonlar: readonly Ton[]): Ton {
  let en: Ton | null = null;
  for (const t of tonlar) if (en === null || TON_ONCELIGI[t] < TON_ONCELIGI[en]) en = t;
  return en ?? 'bilinmiyor';
}

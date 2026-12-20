// Vade dilimi, veri durumu ve yön için tasarım tonları (Finans ve Vadeler ortak).
import type { VadeDilimi } from '@ofis/contracts';
import type { Ton } from '../../tasarim/ton.js';

export const DILIM_TONU: Readonly<Record<VadeDilimi, Ton>> = {
  gecikmis: 'hata', bugun: 'uyari', gun_1_7: 'uyari', gun_8_30: 'surec', ileri: 'durgun', tarih_eksik: 'bilinmiyor',
};

export const VERI_DURUMU_TONU = { guncel: 'iyi', eski: 'uyari', erisim_yok: 'hata' } as const satisfies Record<string, Ton>;

/** CSS değişkeni olarak ton rengi; `vurguRef` ile `--t-vurgu`ya yazılır. */
export function tonVurgusu(t: Ton): string {
  return `var(--t-${t}-dolu)`;
}

/** Bir müşteri grubunun en kötü dilim tonu; kalan gün küçük olan önce. */
export function dilimEnKotu(dilimler: readonly VadeDilimi[]): Ton {
  const sira: readonly Ton[] = ['hata', 'uyari', 'surec', 'durgun', 'bilinmiyor', 'iyi'];
  let en = 5;
  for (const d of dilimler) en = Math.min(en, sira.indexOf(DILIM_TONU[d]));
  return sira[en] ?? 'bilinmiyor';
}

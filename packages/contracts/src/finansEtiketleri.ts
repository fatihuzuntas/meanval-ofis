// Finans ve vade kalem türlerinin ekran etiketleri: ham enum (taksit, alan_adi) ekrana çıkmaz (canlı tur 11c).
import type { HizmetTuru, VadeKaynagi } from './finans.js';

export const HIZMET_TURU_ETIKETLERI: Readonly<Record<HizmetTuru, string>> = {
  alan_adi: 'Alan adı yenileme',
  sunucu: 'Sunucu yenileme',
  hosting: 'Hosting yenileme',
  sms: 'SMS paketi yenileme',
  mail: 'E-posta yenileme',
  reklam: 'Reklam yenileme',
  bakim: 'Bakım yenileme',
  uygulama: 'Uygulama yenileme',
  diger: 'Diğer hizmet yenileme',
};

// Kasa faturası türleri (abonelik `FaturaTuruSemasi`).
const FATURA_TURU_ETIKETLERI: Readonly<Record<string, string>> = {
  domain: 'Alan adı', sunucu: 'Sunucu', yazilim: 'Yazılım', ev: 'Ev', diger: 'Diğer',
};

const BILINMEYEN_TUR = 'Diğer';

function sozluktenAl(sozluk: Readonly<Record<string, string>>, tur: string): string {
  return Object.hasOwn(sozluk, tur) ? (sozluk[tur] ?? BILINMEYEN_TUR) : BILINMEYEN_TUR;
}

/** Hizmet türünün ekran etiketi; şema dışı tür ham gösterilmez. */
export function hizmetTuruEtiketi(tur: string): string {
  return sozluktenAl(HIZMET_TURU_ETIKETLERI, tur);
}

/** Vade kalemi türünün ekran etiketi: taksit, hizmet yenilemesi ya da kasa faturası. */
export function vadeTuruEtiketi(kaynak: VadeKaynagi, tur: string): string {
  if (kaynak === 'payment') return 'Taksit';
  return kaynak === 'bill' ? sozluktenAl(FATURA_TURU_ETIKETLERI, tur) : hizmetTuruEtiketi(tur);
}

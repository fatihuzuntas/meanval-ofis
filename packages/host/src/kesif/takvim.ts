// Keşif tarama sıklığı (saf). Host açıkken "vadesi geldiyse tara" denetimi; uyandırma yok.
import { KESIF_UYARI_ESIGI_GUN, type KesifAgHataKodu, type KesifUyarisi } from '@ofis/contracts';

export const SAAT_MS = 3_600_000;
export const GUN_MS = 24 * SAAT_MS;
export const GUNLUK_MS = GUN_MS;
export const HAFTALIK_MS = 7 * GUN_MS;
/** Ardışık hata sayısına göre geri çekilme: 1, 2, 3+ hata. */
export const HATA_GERI_CEKILME_MS: readonly number[] = [SAAT_MS, 6 * SAAT_MS, GUN_MS];
export const HIZ_SINIRI_AZAMI_MS = GUN_MS;

export interface TaramaDurumu {
  /** En yeni sicil (ya da desteklenmiyorsa DNS) gözleminin zamanı; hiç yoksa null. */
  sonDenemeAt: number | null;
  /** RDAP'siz TLD: yalnız DNS, haftalık. */
  desteklenmiyor: boolean;
  sonDurum: 'tamam' | 'bulunamadi' | 'hata' | null;
  /** Doğrulanmış bitişe kalan gün. */
  kalanGun: number | null;
  ardisikHata: number;
  hataKodu: KesifAgHataKodu | null;
  /** Bellekteki Retry-After (sn); bilinmiyorsa null. */
  bekleSn: number | null;
}

function aralik(d: TaramaDurumu): number {
  if (d.desteklenmiyor) return HAFTALIK_MS;
  if (d.sonDurum === 'hata') {
    if (d.hataKodu === 'hiz_siniri' && d.bekleSn !== null) return Math.min(d.bekleSn * 1000, HIZ_SINIRI_AZAMI_MS);
    const sira = Math.min(Math.max(d.ardisikHata, 1), HATA_GERI_CEKILME_MS.length) - 1;
    return HATA_GERI_CEKILME_MS[sira] ?? GUN_MS;
  }
  if (d.sonDurum === 'bulunamadi') return GUNLUK_MS;
  if (d.kalanGun !== null && d.kalanGun < KESIF_UYARI_ESIGI_GUN) return GUNLUK_MS;
  return HAFTALIK_MS;
}

/** Sonraki taramanın zamanı (epoch ms); hiç gözlem yoksa 0 (hemen). */
export function sonrakiTarama(d: TaramaDurumu): number {
  return d.sonDenemeAt === null ? 0 : d.sonDenemeAt + aralik(d);
}

export function vadesiGeldi(d: TaramaDurumu, simdi: number): boolean {
  return simdi >= sonrakiTarama(d);
}

export function uyariBelirle(kalanGun: number | null): KesifUyarisi {
  if (kalanGun === null) return 'bilinmiyor';
  if (kalanGun < 0) return 'gecti';
  if (kalanGun < KESIF_UYARI_ESIGI_GUN) return 'yaklasiyor';
  return 'yok';
}

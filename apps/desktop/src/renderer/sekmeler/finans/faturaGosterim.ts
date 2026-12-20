import type { FaturaBelgeTuru, FaturaDurumu, FaturaSinifi, FaturaDogrulamaNedeni } from '@ofis/contracts';
export const BELGE_TURU_ETIKETLERI: Record<FaturaBelgeTuru, string> = { e_arsiv: 'e-Arşiv', e_fatura: 'e-Fatura', kagit: 'Kâğıt', serbest_meslek_makbuzu: 'Serbest meslek makbuzu' };
export const FATURA_DURUM_ETIKETLERI: Record<FaturaDurumu, string> = { taslak: 'Taslak', kesildi: 'Kesildi', iptal: 'İptal' };
export const FATURA_SINIF_ETIKETLERI: Record<FaturaSinifi, string> = { tamam: 'Tamam', kesildi_odenmedi: 'Kesildi, ödenmedi', fatura_gerekmez: 'Fatura gerekmez', dogrulanacak: 'Doğrulanacak', odendi_kesilmedi: 'Ödendi, kesilmedi', bekliyor: 'Bekliyor' };
export const FATURA_NEDEN_ETIKETLERI: Record<FaturaDogrulamaNedeni, string> = { sahiplik: 'Sahiplik', iliski: 'İlişki', ortak: 'Ortak', ic_marka: 'İç marka', tutar_eksik: 'Tutar eksik' };

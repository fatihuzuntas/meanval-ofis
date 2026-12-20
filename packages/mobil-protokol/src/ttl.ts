// Yük sınıfları, yaşam süreleri ve zaman penceresi denetimi (mobil-uygulama §4).
// Sınıf zarf başlığında yoktur (röle görmez); başlıkta yalnız yön başına tek tip `bitis` bulunur.
// Sınıfın kısa ömrü (ör. anlık 10 dk) alıcıda, yük çözüldükten sonra `zaman`a göre denetlenir.
import { z } from 'zod';
import { ProtokolHatasi } from './hatalar.js';

export const ZARF_SINIFLARI = ['anlik', 'kisisel', 'is', 'esitle', 'durum'] as const;
export const ZarfSinifiSemasi = z.enum(ZARF_SINIFLARI);
export type ZarfSinifi = z.infer<typeof ZarfSinifiSemasi>;
export type ZarfYonu = 'tm' | 'mt';

export const DAKIKA_MS = 60_000;
export const SAAT_MS = 3_600_000;
export const GUN_MS = 86_400_000;

/** Gönderen saatinin ileri kayma toleransı. */
export const SAAT_KAYMASI_MS = 5 * DAKIKA_MS;

/** Yük sınıfı başına en uzun geçerlilik (`zaman`dan itibaren). */
export const TTL_SINIF_EN_COK_MS = {
  anlik: 10 * DAKIKA_MS,
  kisisel: GUN_MS,
  is: 7 * GUN_MS,
  esitle: SAAT_MS,
  durum: GUN_MS,
} as const satisfies Record<ZarfSinifi, number>;

/** Yön başına en uzun `bitis − zaman` (rölenin gördüğü tek sınır). */
export const YON_TTL_EN_COK_MS = { tm: TTL_SINIF_EN_COK_MS.is, mt: TTL_SINIF_EN_COK_MS.durum } as const satisfies Record<
  ZarfYonu,
  number
>;

/** `is` sınıfı yapılandırma varsayılanı (ofis.yaml mobil.isTtlSaat = 72). */
export const IS_TTL_VARSAYILAN_SAAT = 72;
export const IS_TTL_VARSAYILAN_MS = IS_TTL_VARSAYILAN_SAAT * SAAT_MS;

/** Tekrar kaydı `bitis`ten sonra bu kadar daha saklanır. */
export const TEKRAR_SAKLAMA_EK_MS = GUN_MS;

export type TtlSiniri = Partial<Record<ZarfSinifi, number>>;

export type ZamanAlanlari = { zaman: number; bitis: number; yon: ZarfYonu };

/** Zarf penceresi: zaman ≤ simdi + kayma, bitis > simdi, bitis − zaman ≤ yön sınırı. */
export function zamanDenetle(baslik: ZamanAlanlari, simdi: number): void {
  if (baslik.zaman > simdi + SAAT_KAYMASI_MS) throw new ProtokolHatasi('zaman_disi', 'zaman ileride');
  if (baslik.bitis <= simdi) throw new ProtokolHatasi('zaman_disi', 'süresi doldu');
  if (baslik.bitis <= baslik.zaman) throw new ProtokolHatasi('ttl_asimi', 'bitis zamandan önce');
  if (baslik.bitis - baslik.zaman > YON_TTL_EN_COK_MS[baslik.yon]) throw new ProtokolHatasi('ttl_asimi');
}

/** Yük sınıfının geçerlilik süresi (is için yapılandırılmış sınır uygulanır). */
export function sinifSuresi(sinif: ZarfSinifi, ttlSiniri?: TtlSiniri): number {
  return Math.min(ttlSiniri?.[sinif] ?? Infinity, TTL_SINIF_EN_COK_MS[sinif]);
}

/** Yük süresi: simdi < zaman + sınıf süresi; aksi `zaman_disi`. */
export function yukSuresiDenetle(sinif: ZarfSinifi, zaman: number, simdi: number, ttlSiniri?: TtlSiniri): void {
  if (simdi >= zaman + sinifSuresi(sinif, ttlSiniri)) throw new ProtokolHatasi('zaman_disi', 'yük süresi doldu');
}

/** Yükün anlamsal bitişi (is için yapılandırılmış saat). */
export function bitisHesapla(sinif: ZarfSinifi, zaman: number, isTtlSaat = IS_TTL_VARSAYILAN_SAAT): number {
  if (sinif === 'is') return zaman + Math.min(isTtlSaat * SAAT_MS, TTL_SINIF_EN_COK_MS.is);
  return zaman + TTL_SINIF_EN_COK_MS[sinif];
}

/** Zarf başlığı bitişi: yön içinde tüm yükler için aynı (sınıf rölede ayırt edilmesin). */
export function zarfBitisi(yon: ZarfYonu, zaman: number, isTtlSaat = IS_TTL_VARSAYILAN_SAAT): number {
  return yon === 'tm' ? bitisHesapla('is', zaman, isTtlSaat) : bitisHesapla('durum', zaman);
}

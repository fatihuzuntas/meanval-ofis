// Protokol, röle ve sonuç hata kodları.
import { z } from 'zod';

/** Protokol yardımcılarının fırlattığı yerel denetim kodları. */
export const PROTOKOL_HATA_KODLARI = [
  'gecersiz_sema',
  'imza_gecersiz',
  'zaman_disi',
  'ttl_asimi',
  'cozulemedi',
  'gecersiz_yuk',
  'tekrar',
  'cok_buyuk',
  'kanit_gecersiz',
  'koken_uyusmuyor',
  'desteklenmiyor',
] as const;
export type ProtokolHataKodu = (typeof PROTOKOL_HATA_KODLARI)[number];

export class ProtokolHatasi extends Error {
  readonly kod: ProtokolHataKodu;
  /** Yük çözüldükten sonraki retlerde (ör. yük süresi doldu) işlem kimliği; alıcı sonucu bildirebilir. */
  readonly islemId: string | undefined;
  constructor(kod: ProtokolHataKodu, mesaj?: string, islemId?: string) {
    super(mesaj ?? kod);
    this.name = 'ProtokolHatasi';
    this.kod = kod;
    this.islemId = islemId;
  }
}

export function protokolHatasiMi(hata: unknown, kod?: ProtokolHataKodu): hata is ProtokolHatasi {
  return hata instanceof ProtokolHatasi && (kod === undefined || hata.kod === kod);
}

/** Röle HTTP `hata.kod` ve WS `hata.kod` kümesi (mobil-uygulama §8). */
export const ROLE_HATA_KODLARI = [
  'gecersiz_istek',
  'imza_gecersiz',
  'zaman_disi',
  'tekrar',
  'cihaz_yok',
  'cihaz_iptal',
  'yetkisiz',
  'esleme_yok',
  'esleme_suresi_doldu',
  'esleme_kullanildi',
  'kuyruk_dolu',
  'cok_buyuk',
  'hiz_siniri',
  'push_kapali',
  'push_abone_yok',
  'push_gecersiz_uc',
  'push_oge_yok',
  'soru_kapali',
  'soru_tavan',
  'soru_saatlik',
  'soru_model_hatasi',
  'soru_ret',
  'ic_hata',
] as const;
export const RoleHataKoduSemasi = z.enum(ROLE_HATA_KODLARI);
export type RoleHataKodu = z.infer<typeof RoleHataKoduSemasi>;

/** HTTP durum kodu eşlemesi (soru_ret yalnız SSE `hata` olayıyla). */
export const ROLE_HATA_HTTP_DURUMU = {
  gecersiz_istek: 400,
  imza_gecersiz: 401,
  zaman_disi: 401,
  tekrar: 401,
  cihaz_iptal: 403,
  yetkisiz: 403,
  cihaz_yok: 404,
  esleme_yok: 404,
  push_oge_yok: 404,
  push_abone_yok: 404,
  esleme_kullanildi: 409,
  esleme_suresi_doldu: 410,
  cok_buyuk: 413,
  hiz_siniri: 429,
  soru_tavan: 429,
  soru_saatlik: 429,
  soru_kapali: 503,
  push_kapali: 503,
  kuyruk_dolu: 503,
  push_gecersiz_uc: 400,
  soru_model_hatasi: 502,
  soru_ret: 200,
  ic_hata: 500,
} as const satisfies Record<RoleHataKodu, number>;

/** Mac → telefon `islem.sonuc.kod` kümesi (mobil-uygulama §5). */
export const SONUC_KODLARI = [
  'gecersiz_yuk',
  'proje_yok',
  'gm_kapali',
  'plan_olusturulamadi',
  'desteklenmiyor',
  'baslamis',
  'surdurulemez',
  'oturum_gerekli',
  'pin_yanlis',
  'pin_kilitli',
  'pin_yok',
  'jeton_gecersiz',
  'kart_kapali',
  'cevrimdisi_onay_yok',
  'suresi_doldu',
  'kayit_modu',
  'kasa_kilitli',
  'hatirlatma_yok',
  'ilac_kapali',
  'revizyon_uyusmuyor',
  'not_yok',
  'salt_okunur',
  'gorev_yok',
  'google_yazma_izni',
  'google_hata',
  'calistir_hatasi',
  'cihaz_iptal',
  'push_yok',
  'belirsiz',
  'ic_hata',
] as const;
export const SonucKoduSemasi = z.enum(SONUC_KODLARI);
export type SonucKodu = z.infer<typeof SonucKoduSemasi>;

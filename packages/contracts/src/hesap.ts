// M10 ek hesaplar (plan §9.1-§9.2): hesap.ekle ve hesap.kaldir sözleşmeleri; Hesaplar ekranı için
// hesap.liste, hesap.etiketDuzenle ve hesap.baglantiTest. `hesap.yokla` ve `calisan.hesapAta`
// gorev.ts'tedir. Renderer yalnız kimlik ve etiket gönderir; hesap klasörü yolu host'ta üretilir
// ve renderer'a dönmez. Bağlantı testi CLI çıktısını taşımaz, yalnız sabit durum/neden kodu.
import { z } from 'zod';

const OfisKimligi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200);

/** agy tek hesaptır (plan §9.1); ikinci kimlik yoktur. */
export const EkHesapSaglayicisiSemasi = z.enum(['claude', 'codex']);
export type EkHesapSaglayicisi = z.infer<typeof EkHesapSaglayicisiSemasi>;

export const HESAP_HATA_KODLARI = {
  /** Varsayılan (`home: varsayilan`) ya da uygulamanın oluşturmadığı hesap: kaldırılamaz/silinemez. */
  korumali: 'hesap_korumali',
  /** Bir çalışan ya da proje sorumlusu hesabı kullanıyor: önce elle başka hesap atanır. */
  kullanimda: 'hesap_kullanimda',
  agyTek: 'agy_tek_hesap',
  /** Resmi çıkış tamamlanamadı: klasör silinmez. */
  cikisBasarisiz: 'cikis_basarisiz',
  ikiliYok: 'ikili_yok',
  klasorSilinemedi: 'klasor_silinemedi',
  /** Sır gibi görünen ya da biçimsiz etiket. */
  etiketGecersiz: 'etiket_gecersiz',
} as const;

/** Hesaplar ekranındaki tüm sağlayıcılar (agy dahil). */
const HesapSaglayicisi = z.enum(['claude', 'codex', 'agy']);

export const HesapEkleParamsSemasi = z.strictObject({
  saglayici: EkHesapSaglayicisiSemasi,
  etiket: z.string().trim().min(1).max(80),
});
export type HesapEkleParams = z.infer<typeof HesapEkleParamsSemasi>;

export const HesapEkleSonucuSemasi = z.strictObject({
  hesapId: OfisKimligi,
  saglayici: EkHesapSaglayicisiSemasi,
  /** Terminal.app'te açılacak `.command` (0700); main yalnız hesap klasörü altındaki yolu açar. */
  komutDosyasi: z.string().min(1),
  durum: z.literal('girisBekliyor'),
});
export type HesapEkleSonucu = z.infer<typeof HesapEkleSonucuSemasi>;

/** `kayit` yalnız ofis kaydını kaldırır; `cikisVeSil` resmi çıkış + hesap klasörünü siler. */
export const HesapKaldirModuSemasi = z.enum(['kayit', 'cikisVeSil']);
export type HesapKaldirModu = z.infer<typeof HesapKaldirModuSemasi>;

export const HesapKaldirParamsSemasi = z.strictObject({ hesapId: OfisKimligi, mod: HesapKaldirModuSemasi });
export type HesapKaldirParams = z.infer<typeof HesapKaldirParamsSemasi>;

export const HesapKaldirSonucuSemasi = z.strictObject({
  hesapId: OfisKimligi,
  mod: HesapKaldirModuSemasi,
  cikisYapildi: z.boolean(),
  klasorSilindi: z.boolean(),
});
export type HesapKaldirSonucu = z.infer<typeof HesapKaldirSonucuSemasi>;

/** Boş dizge = etiketi kaldır; kontrol karakteri (satır sonu dahil) reddedilir. */
export const HesapEtiketDuzenleParamsSemasi = z.strictObject({
  hesapId: OfisKimligi,
  etiket: z.string().trim().max(80).regex(/^[^\p{Cc}]*$/u),
});
export type HesapEtiketDuzenleParams = z.infer<typeof HesapEtiketDuzenleParamsSemasi>;

export const HesapEtiketDuzenleSonucuSemasi = z.strictObject({
  hesapId: OfisKimligi,
  etiket: z.string().min(1).max(80).nullable(),
});
export type HesapEtiketDuzenleSonucu = z.infer<typeof HesapEtiketDuzenleSonucuSemasi>;

export const HesapBaglantiDurumuSemasi = z.enum(['bagli', 'bagliDegil', 'denetlenemedi']);
export type HesapBaglantiDurumu = z.infer<typeof HesapBaglantiDurumuSemasi>;

/** Sabit kod; CLI çıktısı asla taşınmaz. */
export const HesapBaglantiNedeniSemasi = z.enum(['ikili_yok', 'dizin_yok', 'yanit_yok']);
export type HesapBaglantiNedeni = z.infer<typeof HesapBaglantiNedeniSemasi>;

export const HesapBaglantiTestParamsSemasi = z.strictObject({ hesapId: OfisKimligi });
export type HesapBaglantiTestParams = z.infer<typeof HesapBaglantiTestParamsSemasi>;

/** `neden` yalnız `denetlenemedi`de dolu; `testZamani` ms. */
export const HesapBaglantiSonucuSemasi = z.strictObject({
  hesapId: OfisKimligi,
  saglayici: HesapSaglayicisi,
  durum: HesapBaglantiDurumuSemasi,
  neden: HesapBaglantiNedeniSemasi.nullable(),
  testZamani: z.number().nonnegative(),
});
export type HesapBaglantiSonucu = z.infer<typeof HesapBaglantiSonucuSemasi>;

/**
 * `varsayilan` = `home: varsayilan`; `yonetilen` = uygulamanın oluşturduğu, kaldırılabilir ek hesap;
 * `baglanti` = son test (hiç test edilmediyse null). Klasör yolu yoktur.
 */
export const HesapKaydiGorunumuSemasi = z.strictObject({
  hesapId: OfisKimligi,
  saglayici: HesapSaglayicisi,
  etiket: z.string().min(1).max(200).nullable(),
  varsayilan: z.boolean(),
  yonetilen: z.boolean(),
  baglanti: HesapBaglantiSonucuSemasi.nullable(),
});
export type HesapKaydiGorunumu = z.infer<typeof HesapKaydiGorunumuSemasi>;

export const HesapKayitListesiParamsSemasi = z.strictObject({});
export const HesapKayitListesiSonucuSemasi = z.strictObject({ hesaplar: z.array(HesapKaydiGorunumuSemasi) });
export type HesapKayitListesiSonucu = z.infer<typeof HesapKayitListesiSonucuSemasi>;

// Takvim (MK1, v4 §27.3) ve Google bağlantısı sözleşmeleri. rpc.ts'i içe aktarmaz (döngü yok).
import { z } from 'zod';

export const TAKVIM_UFUK_GUN = 14;
export const GOOGLE_KAPSAMLARI = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/tasks',
] as const;
/** Google görev kimliği (Tasks API `id`); opak, kişisel değil. */
export const TakvimGorevIdSemasi = z.string().min(1).max(256);

const Kimlik = z.uuid();
const Zaman = z.int().nonnegative();
const Gun = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const TakvimKaynakTuruSemasi = z.enum(['eventkit', 'google']);
export const TakvimIcerikSemasi = z.enum(['takvim', 'gorev']);
export const TakvimSinifSemasi = z.enum(['ozel', 'saglik']);
export const TakvimTelegramGorunumuSemasi = z.enum(['sayi', 'saat', 'baslik']);
export const TakvimKaynakDurumuSemasi = z.enum([
  'tamam', 'izin_yok', 'izin_sorulmadi', 'izin_kisitli', 'hata', 'yeniden_baglan', 'bekliyor',
]);
/** Satırdaki kaynak rozeti: Google yedeği "kaynak: Google (Mac Takvim erişimi yok)" olarak görünür. */
export const TakvimRozetiSemasi = z.enum(['mac', 'google', 'google_yedek']);
export const MantiksalIdSemasi = z.string().regex(/^[a-z0-9_-]{1,64}$/);

/** Kişisel metin alanı: sınıf etiketi taşır; kayıt modunda sunum() gizler. */
const TakvimMetni = z.strictObject({ sinif: TakvimSinifSemasi, deger: z.string().max(2000) });

export const TakvimKaynakAyarlaParamsSemasi = z.strictObject({
  id: Kimlik,
  sinif: TakvimSinifSemasi,
  telegramGorunumu: TakvimTelegramGorunumuSemasi,
  mantiksalId: MantiksalIdSemasi.nullable(),
}).refine(p => !(p.sinif === 'saglik' && p.telegramGorunumu === 'baslik'), {
  message: 'Sağlık takviminde Telegram başlık görünümü seçilemez', path: ['telegramGorunumu'],
});
export const TakvimListeParamsSemasi = z.strictObject({ gun: z.int().min(1).max(TAKVIM_UFUK_GUN).optional() });
export const TakvimIzinIsteParamsSemasi = z.strictObject({ tur: z.enum(['takvim', 'animsatici']) });
export const GoogleBaglanParamsSemasi = z.strictObject({ baglantiId: Kimlik.optional() }).nullish();
export const GoogleKaldirParamsSemasi = z.strictObject({ id: Kimlik });

// Google Tasks yazımı (kişisel, geri alınabilir; onay kapısı yok). Yalnız `google` + `gorev` kaynağına.
const GorevBasligi = z.string().trim().min(1).max(1024);
/** Liste notu (`TakvimMetni`) sınırıyla aynı: yazılan not listede kırpılmadan görünür. */
export const GOREV_NOTU_SINIRI = 2000;
const GorevNotu = z.string().max(GOREV_NOTU_SINIRI);
export const TakvimGorevEkleParamsSemasi = z.strictObject({
  kaynakId: Kimlik,
  baslik: GorevBasligi,
  not: GorevNotu.optional(),
  vadeGun: Gun.optional(),
});
export const TakvimGorevGuncelleParamsSemasi = z.strictObject({
  kaynakId: Kimlik,
  gorevId: TakvimGorevIdSemasi,
  baslik: GorevBasligi.optional(),
  not: GorevNotu.nullable().optional(),
  vadeGun: Gun.nullable().optional(),
  tamamlandi: z.boolean().optional(),
}).refine(p => p.baslik !== undefined || p.not !== undefined || p.vadeGun !== undefined || p.tamamlandi !== undefined, {
  message: 'En az bir alan değişmeli',
});
export const TakvimGorevSilParamsSemasi = z.strictObject({ kaynakId: Kimlik, gorevId: TakvimGorevIdSemasi });

const Kaynak = z.strictObject({
  id: Kimlik,
  tur: TakvimKaynakTuruSemasi,
  icerik: TakvimIcerikSemasi,
  sinif: TakvimSinifSemasi,
  telegramGorunumu: TakvimTelegramGorunumuSemasi,
  mantiksalId: MantiksalIdSemasi.nullable(),
  durum: TakvimKaynakDurumuSemasi,
  sonBasari: Zaman.nullable(),
  /** Bu yenilemede görünen veride kullanılıyor mu (öncelik: Mac Takvim). */
  kullaniliyor: z.boolean(),
  ad: TakvimMetni,
  /** Yalnız Google görev kaynağında: bağlantı bağlı ve görev yazma izni var mı. */
  yazilabilir: z.boolean().optional(),
});
const Olay = z.strictObject({
  kaynakId: Kimlik,
  baslangic: Zaman,
  bitis: Zaman,
  tumGun: z.boolean(),
  /** Tüm-gün kaydında İstanbul günü (bitiş dışlayıcı); saat dilimi kaymasından bağımsız. */
  baslangicGun: Gun.nullable(),
  bitisGun: Gun.nullable(),
  rozet: TakvimRozetiSemasi,
  baslik: TakvimMetni,
});
const Gorev = z.strictObject({
  kaynakId: Kimlik,
  gorevId: TakvimGorevIdSemasi,
  vadeGun: Gun.nullable(),
  vadeAni: Zaman.nullable(),
  rozet: TakvimRozetiSemasi,
  /** Google'da bugün tamamlananlar da listelenir; Mac Anımsatıcıları her zaman false. */
  tamamlandi: z.boolean(),
  baslik: TakvimMetni,
  not: TakvimMetni.nullable(),
  /** Google'daki not liste sınırından (2000) uzun: burada salt okunur. */
  notKirpildi: z.boolean().optional(),
});
export const GoogleDurumuSemasi = z.strictObject({
  istemci: z.enum(['yok', 'hazir']),
  akis: z.enum(['yok', 'bekliyor']),
  akisHatasi: z.enum(['hesap_eslesmedi', 'akis']).optional(),
  /** `yazma`: Google görev yazma kapsamı verildi mi (bilinmiyorsa true; ilk 403'te false olur). */
  baglantilar: z.array(z.strictObject({ id: Kimlik, durum: z.enum(['bagli', 'yeniden_baglan']), yazma: z.boolean() })),
});
export const TakvimListeSonucuSemasi = z.strictObject({
  kaynaklar: z.array(Kaynak),
  olaylar: z.array(Olay),
  gorevler: z.array(Gorev),
  /** Son başarılı yenileme eski (ağ/izin yok): panel "eski" etiketi gösterir. */
  eski: z.boolean(),
  sonYenileme: Zaman.nullable(),
  /** Mac Takvim/Anımsatıcılar izni (son deneme); hiç denenmediyse null. "İzin gerekli" bandı buradan. */
  mac: z.strictObject({ takvim: TakvimKaynakDurumuSemasi, animsatici: TakvimKaynakDurumuSemasi }).nullable(),
  google: GoogleDurumuSemasi,
});
export const TakvimYenileSonucuSemasi = z.strictObject({
  kaynaklar: z.array(z.strictObject({ id: Kimlik, durum: TakvimKaynakDurumuSemasi })),
  eski: z.boolean(),
});
export const TakvimKaynakAyarlaSonucuSemasi = z.strictObject({ id: Kimlik, sinif: TakvimSinifSemasi });
export const TakvimIzinIsteSonucuSemasi = z.strictObject({
  tur: z.enum(['takvim', 'animsatici']),
  durum: z.enum(['tamam', 'izin_yok', 'izin_sorulmadi', 'izin_kisitli', 'zaman_asimi', 'uygulama_kapali', 'hata']),
});
/** `url` sistem tarayıcısında açılır (main); loopback dinleyicisi `sonaErme`de kapanır. */
export const GoogleBaglanSonucuSemasi = z.strictObject({ url: z.url(), sonaErme: Zaman });
export const GoogleKaldirSonucuSemasi = z.strictObject({ id: Kimlik, kaldirildi: z.boolean() });
/** Görev yazım sonucu yalnız kimlik taşır (başlık/not dönmez). */
export const TakvimGorevYazimSonucuSemasi = z.strictObject({ kaynakId: Kimlik, gorevId: TakvimGorevIdSemasi });
export const TakvimGorevSilSonucuSemasi = z.strictObject({ kaynakId: Kimlik, gorevId: TakvimGorevIdSemasi, silindi: z.boolean() });

export type TakvimKaynakTuru = z.infer<typeof TakvimKaynakTuruSemasi>;
export type TakvimIcerik = z.infer<typeof TakvimIcerikSemasi>;
export type TakvimSinif = z.infer<typeof TakvimSinifSemasi>;
export type TakvimTelegramGorunumu = z.infer<typeof TakvimTelegramGorunumuSemasi>;
export type TakvimKaynakDurumu = z.infer<typeof TakvimKaynakDurumuSemasi>;
export type TakvimRozeti = z.infer<typeof TakvimRozetiSemasi>;
export type TakvimKaynakAyarlaParams = z.infer<typeof TakvimKaynakAyarlaParamsSemasi>;
export type TakvimListeSonucu = z.infer<typeof TakvimListeSonucuSemasi>;
export type TakvimYenileSonucu = z.infer<typeof TakvimYenileSonucuSemasi>;
export type TakvimIzinIsteSonucu = z.infer<typeof TakvimIzinIsteSonucuSemasi>;
export type GoogleDurumu = z.infer<typeof GoogleDurumuSemasi>;
export type GoogleBaglanSonucu = z.infer<typeof GoogleBaglanSonucuSemasi>;
export type TakvimGorevEkleParams = z.infer<typeof TakvimGorevEkleParamsSemasi>;
export type TakvimGorevGuncelleParams = z.infer<typeof TakvimGorevGuncelleParamsSemasi>;
export type TakvimGorevSilParams = z.infer<typeof TakvimGorevSilParamsSemasi>;
export type TakvimGorevYazimSonucu = z.infer<typeof TakvimGorevYazimSonucuSemasi>;
export type TakvimGorevSilSonucu = z.infer<typeof TakvimGorevSilSonucuSemasi>;

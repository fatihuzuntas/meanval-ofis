// Keşif: alan adı sicili (RDAP) ve DNS gözlemi. Kaynaklar: elle, proje kaydı, Coolify FQDN, Showcase.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import { FinansTarihSemasi } from './finans.js';
import { GozlemZamaniSemasi, OrtamKimligiSemasi } from './ortamlar.js';

export const KESIF_METOTLARI = ['kesif.liste', 'kesif.tara', 'kesif.alanEkle', 'kesif.alanSil'] as const;
export type KesifMetodu = (typeof KESIF_METOTLARI)[number];

export const KESIF_HATA_KODLARI = ['kayit_modu', 'gecersiz_alan', 'alan_var', 'alan_yok', 'alan_siniri'] as const;
export type KesifHataKodu = (typeof KESIF_HATA_KODLARI)[number];

export const KESIF_UYARI_ESIGI_GUN = 45;
export const KESIF_BAYAT_GUN = 90;
export const KESIF_ALAN_AZAMI = 500;
export const KESIF_ELLE_AZAMI = 200;

/** Küçük harf, punycode, sonda nokta yok; en az iki etiket. */
export const AlanAdiSemasi = z.string().max(253)
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/);
/** Kullanıcı girdisi: URL, büyük harf, sonda nokta gelebilir; host normalize eder. */
export const AlanAdiGirdisiSemasi = z.string().trim().min(3).max(300);

export const KesifKaynagiSemasi = z.enum(['elle', 'proje', 'coolify', 'showcase']);
export const KesifAgHataKoduSemasi = z.enum([
  'izinsiz_hedef', 'ozel_adres', 'yonlendirme', 'zaman_asimi', 'hiz_siniri',
  'gecersiz_yanit', 'asiri_buyuk', 'erisilemedi', 'ad_cozulemedi',
]);
export const KesifSicilDurumuSemasi = z.enum(['tamam', 'bulunamadi', 'desteklenmiyor', 'hata', 'bekliyor']);
export const KesifUyarisiSemasi = z.enum(['yok', 'yaklasiyor', 'gecti', 'bilinmiyor']);

export const KesifSicilSemasi = z.strictObject({
  /** Son denemenin durumu. */
  durum: KesifSicilDurumuSemasi,
  /** Son denemenin sicil kaynağı (.tr için whois). */
  kaynak: z.enum(['rdap', 'whois']).nullable(),
  /** Son DOĞRULANMIŞ bitiş (UTC). */
  bitis: z.iso.datetime().nullable(),
  /** Aynı anın İstanbul günü. */
  bitisGun: FinansTarihSemasi.nullable(),
  /** bitisGun − bugün (İstanbul); geçmişse negatif. */
  kalanGun: z.int().nullable(),
  kayitSirketi: z.string().max(200).nullable(),
  /** Bitişi veren gözlemin zamanı. */
  dogrulamaAt: GozlemZamaniSemasi.nullable(),
  sonDenemeAt: GozlemZamaniSemasi.nullable(),
  hata: KesifAgHataKoduSemasi.nullable(),
  /** dogrulamaAt, KESIF_BAYAT_GUN'den eski. */
  bayat: z.boolean(),
});

export const KesifAdresSemasi = z.strictObject({
  fqdn: AlanAdiSemasi,
  a: z.array(z.string().max(45)).max(16),
  aaaa: z.array(z.string().max(45)).max(16),
  cname: z.string().max(253).nullable(),
  ipGrubu: z.string().max(200).nullable(),
  durum: z.enum(['tamam', 'bulunamadi', 'hata', 'bekliyor']),
  gozlemAt: GozlemZamaniSemasi.nullable(),
});

export const KesifAlaniSemasi = z.strictObject({
  /** Kayıtlı alan adı; satır kimliği. */
  alan: AlanAdiSemasi,
  kaynaklar: z.array(KesifKaynagiSemasi).min(1),
  /** true ise kesif.alanSil ile silinebilir. */
  elle: z.boolean(),
  /** proje.kurum ve Coolify panel kurumu; elle/showcase boş. */
  kurumIdler: z.array(OrtamKimligiSemasi),
  sicil: KesifSicilSemasi,
  uyari: KesifUyarisiSemasi,
  ns: z.array(z.string().max(253)).max(16),
  mx: z.array(z.string().max(253)).max(16),
  /** Kayıtlı alanın kendisi + keşfedilen alt adlar. */
  adresler: z.array(KesifAdresSemasi).max(32),
  /** Showcase kaydındaki bitiş; yoksa null. Fark kartı KM 07'de, burada salt okunur. */
  kayitBitisGun: FinansTarihSemasi.nullable(),
  /** bitisGun − kayitBitisGun (gün); ikisinden biri yoksa null. */
  kayitFarkiGun: z.int().nullable(),
});

export const KesifListeParamsSemasi = z.strictObject({ kurumId: OrtamKimligiSemasi.optional() });
export const KesifListeSonucuSemasi = z.strictObject({
  /** Kayıt modu: true ve alanlar boş. */
  gizli: z.boolean(),
  /** Son tamamlanan taramanın bitişi. */
  observedAt: GozlemZamaniSemasi.nullable(),
  taraniyor: z.boolean(),
  uyariEsigiGun: z.int().positive(),
  bootstrapTarihi: FinansTarihSemasi,
  alanlar: z.array(KesifAlaniSemasi).max(KESIF_ALAN_AZAMI),
  /** Yük bütçesi aşıldı: sondaki satırların alt adları ya da satırların kendisi atıldı. */
  kirpildi: z.boolean().optional(),
});

export const KesifTaraParamsSemasi = z.strictObject({ alan: AlanAdiSemasi.optional() });
export const KesifTaraSonucuSemasi = z.strictObject({
  /** false: zaten sürüyor ya da izlenecek alan yok. */
  baslatildi: z.boolean(),
  alanSayisi: z.int().nonnegative(),
});

export const KesifAlanEkleParamsSemasi = z.strictObject({ alan: AlanAdiGirdisiSemasi });
export const KesifAlanSilParamsSemasi = z.strictObject({ alan: AlanAdiSemasi });
export const KesifAlanYazimSonucuSemasi = z.strictObject({ alan: AlanAdiSemasi });

export const KESIF_SEMALARI = {
  'kesif.liste': { params: KesifListeParamsSemasi, sonuc: KesifListeSonucuSemasi },
  'kesif.tara': { params: KesifTaraParamsSemasi, sonuc: KesifTaraSonucuSemasi },
  'kesif.alanEkle': { params: KesifAlanEkleParamsSemasi, sonuc: KesifAlanYazimSonucuSemasi },
  'kesif.alanSil': { params: KesifAlanSilParamsSemasi, sonuc: KesifAlanYazimSonucuSemasi },
} as const satisfies Record<KesifMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type KesifKaynagi = z.infer<typeof KesifKaynagiSemasi>;
export type KesifAgHataKodu = z.infer<typeof KesifAgHataKoduSemasi>;
export type KesifSicilDurumu = z.infer<typeof KesifSicilDurumuSemasi>;
export type KesifUyarisi = z.infer<typeof KesifUyarisiSemasi>;
export type KesifSicil = z.infer<typeof KesifSicilSemasi>;
export type KesifAdres = z.infer<typeof KesifAdresSemasi>;
export type KesifAlani = z.infer<typeof KesifAlaniSemasi>;
export type KesifListeParams = z.infer<typeof KesifListeParamsSemasi>;
export type KesifListeSonucu = z.infer<typeof KesifListeSonucuSemasi>;
export type KesifTaraParams = z.infer<typeof KesifTaraParamsSemasi>;
export type KesifTaraSonucu = z.infer<typeof KesifTaraSonucuSemasi>;
export type KesifAlanEkleParams = z.infer<typeof KesifAlanEkleParamsSemasi>;
export type KesifAlanSilParams = z.infer<typeof KesifAlanSilParamsSemasi>;
export type KesifAlanYazimSonucu = z.infer<typeof KesifAlanYazimSonucuSemasi>;

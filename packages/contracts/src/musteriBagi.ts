// Müşteri bağları: müşteriyi yerel varlıklara (proje, repo, Coolify uygulaması, klasör, alan adı, panel)
// bağlayan yalnız yerel kayıtlar (göç 018 `musteri_bagi`). Showcase'e yazılmaz; model çağrısı yok.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import { FinansTarihSemasi } from './finans.js';
import { MusteriKimligiSemasi } from './musteri.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const MUSTERI_BAGI_METOTLARI = ['musteri.baglar', 'musteri.bagEkle', 'musteri.bagKarar', 'musteri.bagSil'] as const;
export type MusteriBagiMetodu = (typeof MUSTERI_BAGI_METOTLARI)[number];

export const MUSTERI_BAGI_HATA_KODLARI = ['kayit_modu', 'musteri_yok', 'bag_var', 'bag_yok', 'gecersiz_bag'] as const;
export type MusteriBagiHataKodu = (typeof MUSTERI_BAGI_HATA_KODLARI)[number];

export const MUSTERI_BAG_AZAMI = 500;
export const BAG_DEGERI_AZAMI = 1024;

export const MusteriBagiTuruSemasi = z.enum(['proje', 'repo', 'coolify_uygulama', 'klasor', 'fqdn', 'panel']);
export const MusteriBagiDurumuSemasi = z.enum(['oneri', 'onayli', 'red']);
/** Bağın kaynağı (elle, oneri, netlestirme ...); değerler dalgalarla artar, DB'de CHECK yok. */
export const MusteriBagiKaynagiSemasi = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
export const BagKimligiSemasi = z.int().positive();

export const MusteriBagiGosterimiSemasi = z.strictObject({
  /** Proje adı, Coolify uygulama adı; bilinmiyorsa null. */
  ad: z.string().max(300).nullable(),
  /** Coolify çalışma durumu ya da keşif uyarısı; yoksa null. */
  canliDurum: z.string().max(40).nullable(),
  /** fqdn bağında doğrulanmış sicil bitişinin İstanbul günü. */
  bitisGun: FinansTarihSemasi.nullable(),
});

export const MusteriBagiSemasi = z.strictObject({
  id: BagKimligiSemasi,
  musteriId: MusteriKimligiSemasi,
  tur: MusteriBagiTuruSemasi,
  deger: z.string().min(1).max(BAG_DEGERI_AZAMI),
  durum: MusteriBagiDurumuSemasi,
  kaynak: MusteriBagiKaynagiSemasi,
  olusturmaAt: GozlemZamaniSemasi,
  kararAt: GozlemZamaniSemasi.nullable(),
  gosterim: MusteriBagiGosterimiSemasi,
});

export const MusteriBaglarParamsSemasi = z.strictObject({ musteriId: MusteriKimligiSemasi });
export const MusteriBaglarSonucuSemasi = z.strictObject({
  /** Kayıt modu: true ve liste boş. */
  gizli: z.boolean(),
  baglar: z.array(MusteriBagiSemasi).max(MUSTERI_BAG_AZAMI),
});

export const MusteriBagEkleParamsSemasi = z.strictObject({
  musteriId: MusteriKimligiSemasi,
  tur: MusteriBagiTuruSemasi,
  /** Ham girdi; host türüne göre normalize eder (repo URL'si → sahip/ad vb.). */
  deger: z.string().trim().min(1).max(BAG_DEGERI_AZAMI),
});
export const MusteriBagKararParamsSemasi = z.strictObject({
  bagId: BagKimligiSemasi,
  karar: z.enum(['onayli', 'red']),
});
export const MusteriBagSilParamsSemasi = z.strictObject({ bagId: BagKimligiSemasi });
export const MusteriBagYazimSonucuSemasi = z.strictObject({ bag: MusteriBagiSemasi });
export const MusteriBagSilSonucuSemasi = z.strictObject({ bagId: BagKimligiSemasi });

export const MUSTERI_BAGI_SEMALARI = {
  'musteri.baglar': { params: MusteriBaglarParamsSemasi, sonuc: MusteriBaglarSonucuSemasi },
  'musteri.bagEkle': { params: MusteriBagEkleParamsSemasi, sonuc: MusteriBagYazimSonucuSemasi },
  'musteri.bagKarar': { params: MusteriBagKararParamsSemasi, sonuc: MusteriBagYazimSonucuSemasi },
  'musteri.bagSil': { params: MusteriBagSilParamsSemasi, sonuc: MusteriBagSilSonucuSemasi },
} as const satisfies Record<MusteriBagiMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type MusteriBagiTuru = z.infer<typeof MusteriBagiTuruSemasi>;
export type MusteriBagiDurumu = z.infer<typeof MusteriBagiDurumuSemasi>;
export type MusteriBagiGosterimi = z.infer<typeof MusteriBagiGosterimiSemasi>;
export type MusteriBagi = z.infer<typeof MusteriBagiSemasi>;
export type MusteriBaglarParams = z.infer<typeof MusteriBaglarParamsSemasi>;
export type MusteriBaglarSonucu = z.infer<typeof MusteriBaglarSonucuSemasi>;
export type MusteriBagEkleParams = z.infer<typeof MusteriBagEkleParamsSemasi>;
export type MusteriBagKararParams = z.infer<typeof MusteriBagKararParamsSemasi>;
export type MusteriBagSilParams = z.infer<typeof MusteriBagSilParamsSemasi>;
export type MusteriBagYazimSonucu = z.infer<typeof MusteriBagYazimSonucuSemasi>;
export type MusteriBagSilSonucu = z.infer<typeof MusteriBagSilSonucuSemasi>;

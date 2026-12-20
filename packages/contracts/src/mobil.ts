// Meanval Cep (mobil-uygulama §13, §14): ofis.yaml `mobil` bölümü ve masaüstü RPC sözleşmesi.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktaracak; döngü olmasın).
import { z } from 'zod';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Röle kökü: https ya da yalnız loopback http; '/' dışında yol, sorgu ve parça yok. */
export function roleUrlGecerliMi(deger: string): boolean {
  if (/[?#]/.test(deger)) return false;
  try {
    const u = new URL(deger);
    if (u.username !== '' || u.password !== '' || u.pathname !== '/') return false;
    if (u.protocol === 'https:') return u.hostname.length > 0;
    return u.protocol === 'http:' && LOOPBACK.has(u.hostname);
  } catch {
    return false;
  }
}

export const MobilYamlSemasi = z.strictObject({
  etkin: z.boolean(),
  roleUrl: z.string().max(512).refine(roleUrlGecerliMi, 'roleUrl https olmalı (http yalnız 127.0.0.1/localhost/[::1]); yol, sorgu ve parça yok'),
  isTtlSaat: z.int().min(1).max(168).optional(),
  pushUfukGun: z.int().min(1).max(7).optional(),
  push: z
    .strictObject({
      ilac: z.boolean().optional(),
      takvim: z.boolean().optional(),
      vade: z.boolean().optional(),
      /** İş bitti/hata/limit push'u; varsayılan açık. */
      is: z.boolean().optional(),
      /** Onay bekliyor push'u; varsayılan açık. */
      onay: z.boolean().optional(),
    })
    .optional(),
});
export type MobilYaml = z.infer<typeof MobilYamlSemasi>;

export const MOBIL_IS_TTL_SAAT_VARSAYILAN = 72;
export const MOBIL_PUSH_UFUK_GUN_VARSAYILAN = 7;

/** Röle kökünü QR biçimine indirger (sondaki '/' yok). */
export function roleKoku(roleUrl: string): string {
  return new URL(roleUrl).origin;
}

export const MOBIL_METOTLARI = [
  'mobil.durum',
  'mobil.anahtarHazirla',
  'mobil.eslemeBaslat',
  'mobil.eslemeDurum',
  'mobil.eslemeOnayla',
  'mobil.eslemeIptal',
  'mobil.cihazIptal',
] as const;
export type MobilMetodu = (typeof MOBIL_METOTLARI)[number];

/** Kayıt modunda da açık kalan mobil metotları (§12). */
export const MOBIL_KAYIT_MODUNDA_ACIK: ReadonlySet<MobilMetodu> = new Set(['mobil.durum', 'mobil.cihazIptal']);

export const MOBIL_HATA_KODLARI = [
  'mobil_kapali',
  'anahtar_yok',
  'role_bagli_degil',
  'esleme_suruyor',
  'esleme_yok',
  'sas_uyusmuyor',
  'keychain_yazilamadi',
  'kayit_modu',
  'cihaz_yok',
] as const;
export type MobilHataKodu = (typeof MOBIL_HATA_KODLARI)[number];

export const MOBIL_KOPRU_DURUMLARI = [
  'kapali', 'anahtar_yok', 'baglaniyor', 'dogrulaniyor', 'bosaltiyor', 'canli', 'bekliyor',
] as const;
export type MobilKopruDurumu = (typeof MOBIL_KOPRU_DURUMLARI)[number];

const MobilKimlik = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
const AcikAnahtar = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Tam = z.int().nonnegative();

export const MobilBosParamsSemasi = z.strictObject({});
export const MobilTamamSonucuSemasi = z.strictObject({ tamam: z.literal(true) });

export const MobilDurumSonucuSemasi = z.strictObject({
  etkin: z.boolean(),
  roleUrl: z.string().max(512).nullable(),
  kopru: z.enum(MOBIL_KOPRU_DURUMLARI),
  /** Mac Ed25519 açık anahtarı: rölenin ROLE_MAC_ANAHTARI değeri. */
  macAnahtari: AcikAnahtar.nullable(),
  cihaz: z
    .strictObject({
      kimlikKisa: z.string().max(8),
      durum: z.enum(['etkin', 'iptal']),
      eslendi: Tam.nullable(),
      pushVar: z.boolean(),
    })
    .nullable(),
  bekleyenGiden: Tam,
  sonBaglanti: Tam.nullable(),
});
export const MobilAnahtarHazirlaSonucuSemasi = z.strictObject({ macAnahtari: AcikAnahtar });
export const MobilEslemeBaslatSonucuSemasi = z.strictObject({
  eslemeId: MobilKimlik,
  qrMetni: z.string().min(1).max(2048),
  bitis: Tam,
});
export const MobilEslemeKimligiParamsSemasi = z.strictObject({ eslemeId: MobilKimlik });
export const MobilEslemeDurumSonucuSemasi = z.strictObject({
  durum: z.enum(['bekliyor', 'sas', 'tamam', 'reddedildi', 'suresi_doldu', 'iptal']),
  sas: z.string().regex(/^\d{6}$/).optional(),
  bitis: Tam,
});
export const MobilEslemeOnaylaParamsSemasi = z.strictObject({
  eslemeId: MobilKimlik,
  sas: z.string().regex(/^\d{6}$/),
});

export type MobilDurumSonucu = z.infer<typeof MobilDurumSonucuSemasi>;
export type MobilAnahtarHazirlaSonucu = z.infer<typeof MobilAnahtarHazirlaSonucuSemasi>;
export type MobilEslemeBaslatSonucu = z.infer<typeof MobilEslemeBaslatSonucuSemasi>;
export type MobilEslemeKimligiParams = z.infer<typeof MobilEslemeKimligiParamsSemasi>;
export type MobilEslemeDurumSonucu = z.infer<typeof MobilEslemeDurumSonucuSemasi>;
export type MobilEslemeOnaylaParams = z.infer<typeof MobilEslemeOnaylaParamsSemasi>;
export type MobilTamamSonucu = z.infer<typeof MobilTamamSonucuSemasi>;

// Metot -> param ve sonuç şeması eşlemesi (host-kopru işi rpcMetot.ts'e bağlar).
// Hiçbir sonuç serbest ad taşımaz (rpc.ts `adIcermez: true`).
export const MOBIL_SEMALARI = {
  'mobil.durum': { params: MobilBosParamsSemasi, sonuc: MobilDurumSonucuSemasi },
  'mobil.anahtarHazirla': { params: MobilBosParamsSemasi, sonuc: MobilAnahtarHazirlaSonucuSemasi },
  'mobil.eslemeBaslat': { params: MobilBosParamsSemasi, sonuc: MobilEslemeBaslatSonucuSemasi },
  'mobil.eslemeDurum': { params: MobilEslemeKimligiParamsSemasi, sonuc: MobilEslemeDurumSonucuSemasi },
  'mobil.eslemeOnayla': { params: MobilEslemeOnaylaParamsSemasi, sonuc: MobilTamamSonucuSemasi },
  'mobil.eslemeIptal': { params: MobilEslemeKimligiParamsSemasi, sonuc: MobilTamamSonucuSemasi },
  'mobil.cihazIptal': { params: MobilBosParamsSemasi, sonuc: MobilTamamSonucuSemasi },
} as const satisfies Record<MobilMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

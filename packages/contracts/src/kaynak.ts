// Yerel kaynak izleyici (bellek, takas, disk, host RSS, PTY duraklama) RPC sözleşmesi.
// Kişisel veri, metin ya da dosya yolu içermez; kayıt modunda da çağrılabilir.
import { z } from 'zod';

export const KAYNAK_METOTLARI = ['kaynak.durum'] as const;

export const KAYNAK_HATA_KODLARI = {
  diskDolu: 'disk_dolu',
  bellekKritik: 'bellek_kritik',
} as const;

export const KaynakKademesiSemasi = z.enum(['normal', 'uyari', 'kritik']);

export const KaynakGunlukTuruSemasi = z.enum([
  'bellek_kademe',
  'disk_kademe',
  'pty_durakladi',
  'pty_surdu',
  'uyku_uyanma',
  'rss_ornek',
]);

const TamSayi = z.int().nonnegative();

export const KaynakGunlukKaydiSemasi = z.strictObject({
  zaman: z.iso.datetime(),
  tur: KaynakGunlukTuruSemasi,
  ayrinti: z.string().max(200).optional(),
});

export const KaynakDurumParamsSemasi = z.strictObject({});

export const KaynakDurumSonucuSemasi = z.strictObject({
  bellek: z.strictObject({
    kademe: KaynakKademesiSemasi,
    basincDuzeyi: TamSayi.nullable(),
    takasKullanilanBayt: TamSayi.nullable(),
    takasToplamBayt: TamSayi.nullable(),
  }),
  disk: z.strictObject({
    kademe: KaynakKademesiSemasi,
    bosBayt: TamSayi.nullable(),
  }),
  host: z.strictObject({
    rssBayt: TamSayi,
  }),
  terminal: z.strictObject({
    canli: TamSayi,
    kabuk: TamSayi,
    duraklamaSayisi: TamSayi,
    duraklamaToplamMs: TamSayi,
  }),
  olculdu: z.iso.datetime().nullable(),
  gunluk: z.array(KaynakGunlukKaydiSemasi).max(500),
});

export type KaynakKademesi = z.infer<typeof KaynakKademesiSemasi>;
export type KaynakGunlukTuru = z.infer<typeof KaynakGunlukTuruSemasi>;
export type KaynakGunlukKaydi = z.infer<typeof KaynakGunlukKaydiSemasi>;
export type KaynakDurumParams = z.infer<typeof KaynakDurumParamsSemasi>;
export type KaynakDurumSonucu = z.infer<typeof KaynakDurumSonucuSemasi>;

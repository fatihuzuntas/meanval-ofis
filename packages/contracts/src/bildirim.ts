// Mac bildirim kanalı sözleşmesi: host → main itme çerçeveleri ve main → host sonucu (v4 §27.0).
// Bu akış yalnız main tarafından tüketilir: renderer'a iletilmez, `event` tablosuna yazılmaz.
// Yükler kapalı kümelerdir (serbest etiket yok); varsayılan yük nötr alan taşır.
import { z } from 'zod';

export const OutboxKimligiSemasi = z.string().min(1).max(200);

/**
 * Bildirimin türü: kapalı küme. `deneme` etkinleştirme ve spike denemesidir. `pin_kilidi`: Telegram PIN
 * 5 yanlışta kilitlendi (güvenlik uyarısı; adsız, eylemsiz).
 */
export const MacBildirimTuruSemasi = z.enum(['hatirlatma', 'vade', 'deneme', 'pin_kilidi', 'onay_bekliyor', 'gorev_bitti']);
/** Zaman dilimi serbest metin değil kapalı kümedir (v4 §27.1). */
export const MacDilimSemasi = z.enum(['sabah', 'ogle', 'aksam', 'gece', 'ek1', 'ek2', 'ek3', 'ek4']);
export const MacEylemSemasi = z.enum(['aldim', 'ertele']);

export const MacBildirimYukuSemasi = z.strictObject({
  outboxId: OutboxKimligiSemasi,
  tur: MacBildirimTuruSemasi,
  dilim: MacDilimSemasi.optional(),
  /** Yalnız `macBildirimdeAd: true` ve sınıf kapısından geçen yerel yükte (v4 §27.0). */
  ad: z.string().min(1).max(120).optional(),
  eylemler: z
    .array(MacEylemSemasi)
    .max(2)
    .refine((d) => new Set(d).size === d.length, 'Eylemler tekrarsız olmalı'),
});

export const MacKapatYukuSemasi = z.strictObject({ outboxId: OutboxKimligiSemasi });

/** `tur` çerçeve ayırıcısıdır (host çerçevesi `olay`/yanıt değildir); yük `yuk` içindedir. */
export const MacBildirimCercevesiSemasi = z.strictObject({
  tur: z.literal('bildirim.mac'),
  yuk: MacBildirimYukuSemasi,
});
export const MacKapatCercevesiSemasi = z.strictObject({
  tur: z.literal('bildirim.macKapat'),
  yuk: MacKapatYukuSemasi,
});
export const MacCercevesiSemasi = z.discriminatedUnion('tur', [MacBildirimCercevesiSemasi, MacKapatCercevesiSemasi]);

/** `bildirim.macSonuc` parametresi: ya `gosterildi` ya `yanit` (v4 §27.0). */
export const MacSonucParamsSemasi = z.union([
  z.strictObject({ outboxId: OutboxKimligiSemasi, gosterildi: z.literal(true) }),
  z.strictObject({ outboxId: OutboxKimligiSemasi, yanit: MacEylemSemasi }),
]);

export const BildirimAboneSonucuSemasi = z.strictObject({ abone: z.literal(true) });
/** `kabul: false` → bu kimlik için yanıt zaten alınmıştı (ilk yazan kazanır). */
export const MacSonucSonucuSemasi = z.strictObject({ kabul: z.boolean() });

/** Outbox çalışanına dönen teslim durumu; `suresi_doldu` panelde "Mac'te gösterilemedi" olur. */
export const MacTeslimDurumuSemasi = z.enum(['iletildi', 'bekliyor', 'suresi_doldu']);

export type MacBildirimTuru = z.infer<typeof MacBildirimTuruSemasi>;
export type MacDilim = z.infer<typeof MacDilimSemasi>;
export type MacEylem = z.infer<typeof MacEylemSemasi>;
export type MacBildirimYuku = z.infer<typeof MacBildirimYukuSemasi>;
export type MacBildirimCercevesi = z.infer<typeof MacBildirimCercevesiSemasi>;
export type MacKapatCercevesi = z.infer<typeof MacKapatCercevesiSemasi>;
export type MacCercevesi = z.infer<typeof MacCercevesiSemasi>;
export type MacSonucParams = z.infer<typeof MacSonucParamsSemasi>;
export type MacTeslimDurumu = z.infer<typeof MacTeslimDurumuSemasi>;

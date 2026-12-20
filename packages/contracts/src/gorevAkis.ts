// `gorev.akis`: tek görevin koşu olayları ofis.db'den, sayfalı (renderer tamponu düşürdüğünde akışı yeniden kurar).
// Sonuç sözleşmesi `rpc.ts` SONUC_SOZLESMELERI'nde değil burada: olaylar.ts → rpc.ts içe aktarımı döngü kurar.
import { z } from 'zod';
import { KayitliOlaySemasi, kosuOlayTuruMu } from './olaylar.js';
import type { SonucSozlesmesi } from './rpc.js';

/** `sinir` verilmezse sayfa boyu. */
export const GOREV_AKIS_VARSAYILAN_SINIR = 500;
/** Bir sayfadaki en çok olay. */
export const GOREV_AKIS_EN_COK = 1000;

export const GorevAkisParamsSemasi = z.strictObject({
  gorevId: z.string().min(1).max(200),
  /** Yalnız bu olay kimliğinden küçükler (geriye sayfalama); yoksa en yeniler. */
  onceId: z.int().positive().optional(),
  sinir: z.int().min(1).max(GOREV_AKIS_EN_COK).optional(),
});
export type GorevAkisParams = z.infer<typeof GorevAkisParamsSemasi>;

export const GorevAkisSonucuSemasi = z.strictObject({
  /** Artan olay kimliği sırasında; yalnız koşu olayları (`KOSU_OLAY_TURLERI`). */
  olaylar: z.array(KayitliOlaySemasi.refine(o => kosuOlayTuruMu(o.type), 'Koşu olayı değil')).max(GOREV_AKIS_EN_COK),
  /** Sayfanın öncesinde (daha küçük kimlikli) olay kaldı mı. */
  dahaVar: z.boolean(),
  /** Sonraki sayfanın `onceId`'si: taranan en küçük kimlik (atlanan olay dahil; boş sayfada da ilerler). */
  sonrakiOnceId: z.int().positive().optional(),
});
export type GorevAkisSonucu = z.infer<typeof GorevAkisSonucuSemasi>;

/**
 * Host kayıtta bunu verir. Olaylar host'ta abonelik çerçevesiyle aynı kayıt modu görünümünden geçmiş döner
 * (genel sunum() ikinci kez uygulanmaz: tür/kimlik alanları bozulmasın); istek sürerken mod değişirse yanıt
 * reddedilir.
 */
export const GOREV_AKIS_SONUC_SOZLESMESI: SonucSozlesmesi = {
  sema: GorevAkisSonucuSemasi, adIcermez: true, modGecisindeRet: true,
};

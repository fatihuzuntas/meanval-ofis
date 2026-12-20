// Bildirim politikası kabul kartı (plan §21.2, §25.2; v4 §27.0). Kart, kanalın alıcısını (takma
// etiket) ve sabit olay türlerini gösterir; kabul `notification.policy_accepted` olayını yazar.
// `karar: 'onizle'` kartın verisini döndürür, `karar: 'kabul'` gösterilen özetle kabul eder.
import { z } from 'zod';
import { TelegramOlayTuruSemasi } from './ofisYaml.js';

export const PolitikaKanaliSemasi = z.enum(['telegram', 'mac']);
// Ayraçlı yazım: düz 64 haneli hex redaksiyonda sır sayılır (olay günlüğündeki biçimle aynı).
const OzetSemasi = z.string().regex(/^[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/);

export const BildirimPolitikaKabulParamsSemasi = z.discriminatedUnion('karar', [
  z.strictObject({ kanal: PolitikaKanaliSemasi, karar: z.literal('onizle') }),
  z.strictObject({
    kanal: PolitikaKanaliSemasi,
    karar: z.literal('kabul'),
    /** Önizlemede gösterilen blok özeti; yapılandırma değiştiyse kabul reddedilir. */
    configHash: OzetSemasi,
    olaylar: z.array(TelegramOlayTuruSemasi).min(1).max(20),
  }),
]);

/** Telegram bağlantısının gözlenen durumu (yalnız Telegram önizlemesinde). Sır değeri taşımaz. */
export const TelegramBaglantiSemasi = z.strictObject({
  sir: z.enum(['hazir', 'bot_yok', 'sohbet_yok']),
  /** Gelen döngüsü (düğme yanıtı/komutlar): kapalı, dinliyor ya da son getUpdates başarısız. */
  dinleme: z.enum(['kapali', 'dinliyor', 'hatali']),
  sonHata: z.int().nonnegative().nullable(),
});

export const BildirimPolitikaKabulSonucuSemasi = z.strictObject({
  kanal: PolitikaKanaliSemasi,
  configHash: OzetSemasi,
  /** Kartta gösterilecek alıcı: takma etiket (sohbet kimliğinin son haneleri), gerçek ad değil. */
  alici: z.string().min(1).max(80),
  olaylar: z.array(TelegramOlayTuruSemasi),
  /** Telegram üçüncü taraf hizmettir (kart notu); Mac yereldir. */
  ucuncuTaraf: z.boolean(),
  /** Bu yapılandırma için geçerli kabul; yoksa null. */
  kabul: z.strictObject({ revizyon: z.uuid(), kabulAni: z.int().nonnegative() }).nullable(),
  baglanti: TelegramBaglantiSemasi.optional(),
});

export type BildirimPolitikaKabulParams = z.infer<typeof BildirimPolitikaKabulParamsSemasi>;
export type TelegramBaglanti = z.infer<typeof TelegramBaglantiSemasi>;
export type BildirimPolitikaKabulSonucu = z.infer<typeof BildirimPolitikaKabulSonucuSemasi>;

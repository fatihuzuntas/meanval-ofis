// Soru-cevap ortak şemaları (mobil-uygulama §10): istek sınırları, sistem istemi, Mac-önce yol sabitleri.
// ws.ts ve role.ts buradan alır (döngüsel import yok).
import { z } from 'zod';

export const SORU_MESAJ_EN_COK = 20;
export const SORU_METIN_EN_COK = 8000;
export const SORU_TOPLAM_EN_COK = 40_000;

export const SoruMesajiSemasi = z.strictObject({
  rol: z.enum(['kullanici', 'asistan']),
  metin: z.string().min(1).max(SORU_METIN_EN_COK),
});
export type SoruMesaji = z.infer<typeof SoruMesajiSemasi>;

/** 1-20 mesaj, son mesaj kullanıcının, toplam ≤ 40.000 karakter. */
export const SoruMesajlariSemasi = z
  .array(SoruMesajiSemasi)
  .min(1)
  .max(SORU_MESAJ_EN_COK)
  .refine((m) => m.at(-1)?.rol === 'kullanici', 'son mesaj kullanıcının olmalı')
  .refine((m) => m.reduce((t, x) => t + x.metin.length, 0) <= SORU_TOPLAM_EN_COK, 'toplam metin çok uzun');

export const SoruIstegiSemasi = z.strictObject({ mesajlar: SoruMesajlariSemasi });
export type SoruIstegi = z.infer<typeof SoruIstegiSemasi>;

/** Yanıtın son satırındaki önerilen iş öneki. */
export const ONERILEN_IS_ONEKI = 'ÖNERİLEN İŞ:';

/** Röle API yolu ile Mac'teki Claude'un ortak sistem istemi. */
export const SORU_SISTEM_ISTEMI = [
  'Sen Meanval Cep içindeki kısa soru-cevap yardımcısısın ve Türkçe yanıt verirsin.',
  'Hiçbir aracın yok: dosyalara, kod depolarına, internete ya da kullanıcının Mac’ine erişemezsin; erişebiliyormuş gibi davranma.',
  'Kullanıcının kişisel, sağlık ya da finans verilerini görmezsin; böyle bir veriye dayanan yanıt uydurma, gerekirse kullanıcıdan özet iste.',
  'Yanıtların kısa, net ve doğrudan olsun; gereksiz giriş ve tekrar yapma. Emin olmadığın yerde bunu açıkça söyle.',
  'Soru kod yazmayı, bir depoda değişiklik yapmayı ya da Mac’te bir iş yürütmeyi gerektiriyorsa yanıtının EN SONUNA tek satır ekle:',
  `${ONERILEN_IS_ONEKI} <Mac’te yürütülecek kısa iş tanımı>`,
  'Bu satırı yalnız gerçekten Mac’te yapılacak bir iş varsa ekle ve ondan sonra başka bir şey yazma.',
].join('\n');

// ---- Mac-önce yol ----
/** Röle Mac'in kabul ya da reddini bu kadar bekler; sonra API'ye düşer. */
export const SORU_MAC_KABUL_MS = 8_000;
/** Kabulden sonra ilk parça için bekleme; dolarsa API'ye düşülür. */
export const SORU_MAC_YANIT_MS = 60_000;
/** Mac → röle tek `soru.parca` çerçevesinin en çok karakteri. */
export const SORU_PARCA_EN_COK = 8000;

export const SoruRetNedeniSemasi = z.enum(['kapali', 'limitli', 'kota_esigi', 'mesgul', 'hata']);
export type SoruRetNedeni = z.infer<typeof SoruRetNedeniSemasi>;

export const SoruKaynakSemasi = z.enum(['mac', 'gemini', 'anthropic']);
export type SoruKaynak = z.infer<typeof SoruKaynakSemasi>;
/** SSE `kaynak` olayı: yanıtı kim üretiyor. */
export const SoruKaynakVerisiSemasi = z.strictObject({ kaynak: SoruKaynakSemasi });

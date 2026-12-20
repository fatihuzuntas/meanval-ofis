// Salt-okuma çalışan ve hesap listesi sözleşmesi (kfinans alıcı, not.ata ve Composer seçicileri).
// Yalnız kimlik, takma ad, sağlayıcı, hesap kimliği, çalışan türü ve hesabın saklanmış model listesi döner;
// kayıt modunda süzülür.
import { z } from 'zod';
import { MODEL_LISTESI_AZAMI, ModelSecenegiSemasi } from './gorev.js';
import { SaglayiciSemasi } from './ofisYaml.js';

const Kimlik = z.string().min(1).max(200);

export const CalisanListeParamsSemasi = z.strictObject({}).optional();
export type CalisanListeParams = z.infer<typeof CalisanListeParamsSemasi>;

export const CalisanListeOgesiSemasi = z.strictObject({
  id: Kimlik,
  takmaAd: z.string().min(1).max(200),
  saglayici: SaglayiciSemasi,
  hesapId: Kimlik,
  tur: z.enum(['rol', 'yonetim', 'proje']),
  gorselDestegi: z.boolean().optional(),
  /** Tek MCP'li koşu profili; `finans` çalışanının işi terminale değil SDK'ya gider. */
  mcpProfili: z.enum(['blender', 'finans']).optional(),
});
export type CalisanListeOgesi = z.infer<typeof CalisanListeOgesiSemasi>;

export const HesapListeOgesiSemasi = z.strictObject({
  id: Kimlik,
  takmaAd: z.string().min(1).max(200),
  saglayici: SaglayiciSemasi,
  /** Son hesap yoklamasının saklanmış model listesi (Composer önerisi); yoklanmadıysa ya da kayıt modunda yok. */
  modeller: z.array(ModelSecenegiSemasi).max(MODEL_LISTESI_AZAMI).optional(),
});
export type HesapListeOgesi = z.infer<typeof HesapListeOgesiSemasi>;

export const CalisanListeSonucuSemasi = z.strictObject({
  calisanlar: z.array(CalisanListeOgesiSemasi),
  hesaplar: z.array(HesapListeOgesiSemasi),
});
export type CalisanListeSonucu = z.infer<typeof CalisanListeSonucuSemasi>;

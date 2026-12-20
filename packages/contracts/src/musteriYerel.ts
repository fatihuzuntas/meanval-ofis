// Müşterinin yalnız Ofis'te tutulan bilgisi (göç 024): sitede backend/panel var mı ve hizmeti kimin ödeyeceği
// (ör. üçüncü kişi). Showcase'e yazılmaz; ödeyecek etiketi kişi adıdır, loga ve olay yüküne girmez.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import { MusteriKimligiSemasi as Kimlik } from './musteri.js';

export const MUSTERI_YEREL_METOTLARI = ['musteri.yerel', 'musteri.yerelKaydet'] as const;
export type MusteriYerelMetodu = (typeof MUSTERI_YEREL_METOTLARI)[number];

export const ODEYECEK_AZAMI = 120;
export const ODEYECEK_LISTE_AZAMI = 200;

export const BackendDurumuSemasi = z.enum(['var', 'yok', 'bilinmiyor']);
/** elle: Kullanıcı işaretledi; bag: onaylı panel bağından; yok: bilgi yok. */
export const BackendKaynagiSemasi = z.enum(['elle', 'bag', 'yok']);
export type BackendDurumu = z.infer<typeof BackendDurumuSemasi>;
export type BackendKaynagi = z.infer<typeof BackendKaynagiSemasi>;

const Odeyecek = z.string().trim().min(1).max(ODEYECEK_AZAMI);

export const MusteriYerelParamsSemasi = z.strictObject({ musteriId: Kimlik });
export const MusteriYerelSonucuSemasi = z.strictObject({
  /** Kayıt modu: true, bilgi boş. */
  gizli: z.boolean(),
  backend: BackendDurumuSemasi,
  backendKaynagi: BackendKaynagiSemasi,
  odeyecekler: z.array(z.strictObject({ hizmetId: Kimlik, etiket: Odeyecek })).max(ODEYECEK_LISTE_AZAMI),
});
/** Backend işareti (`bilinmiyor`: işaret silinir) ya da hizmetin ödeyecek etiketi (null: silinir). */
export const MusteriYerelKaydetParamsSemasi = z.union([
  z.strictObject({ musteriId: Kimlik, backend: BackendDurumuSemasi }),
  z.strictObject({ musteriId: Kimlik, hizmetId: Kimlik, odeyecek: Odeyecek.nullable() }),
]);

export const MUSTERI_YEREL_SEMALARI = {
  'musteri.yerel': { params: MusteriYerelParamsSemasi, sonuc: MusteriYerelSonucuSemasi },
  'musteri.yerelKaydet': { params: MusteriYerelKaydetParamsSemasi, sonuc: MusteriYerelSonucuSemasi },
} as const satisfies Record<MusteriYerelMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type MusteriYerelParams = z.infer<typeof MusteriYerelParamsSemasi>;
export type MusteriYerelSonucu = z.infer<typeof MusteriYerelSonucuSemasi>;
export type MusteriYerelKaydetParams = z.infer<typeof MusteriYerelKaydetParamsSemasi>;

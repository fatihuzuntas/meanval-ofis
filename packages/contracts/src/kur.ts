// Döviz kuru ve TL tahsilat: kur 10^4 ölçekli tamsayı (50,6286 → 506286), kaynak TCMB Döviz Satış bülteni ya da
// elle giriş (aynı gün için elle kazanır). Karşılık yarım yukarı yuvarlanır; Showcase `karsilikKurus` ile aynı formül.
// `kur.liste` Finans'taki Kurlar listesi (yalnız `ui`; kayıt modunda `gizli`). Tutar ve kur modele gitmez.
// Bu dosya bakim.ts'i ve rpc.ts'i içe aktarmaz (onlar buradan alır; döngü olmasın).
import { z } from 'zod';
import { FinansTarihSemasi as Gun } from './finans.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const KUR_OLCEK = 10_000;
/** Kur sınırları (Showcase `KUR_E4_ALT/UST`): 1,0000 – 10.000,0000. */
export const KUR_E4_ALT = 10_000;
export const KUR_E4_UST = 100_000_000;
/** Eksik tahsilat alacağın %1'ine (bp) kadar tam sayılır. */
export const TAHSILAT_TAM_ESIK_BP = 100;
/** Sunucu bandı: tam tahsilatta karşılık alacağın ±%5'i (bp) içinde. */
export const TAHSILAT_BANT_BP = 500;
export const KUR_LISTE_AZAMI = 120;

export const KurE4Semasi = z.int().min(KUR_E4_ALT).max(KUR_E4_UST);
export const DovizParaSemasi = z.enum(['USD', 'EUR']);
export const DovizKuruKaynagiSemasi = z.enum(['tcmb', 'elle']);
export type DovizPara = z.infer<typeof DovizParaSemasi>;
export type DovizKuruKaynagi = z.infer<typeof DovizKuruKaynagiSemasi>;

/** Kartta gösterilen kur: bülten günü (elle girişte ödeme günü) ve 4 günden eski bülten işareti. */
export const KurBilgisiSemasi = z.strictObject({
  kurE4: KurE4Semasi, bultenGunu: Gun, kaynak: DovizKuruKaynagiSemasi, eski: z.boolean(),
});
export type KurBilgisi = z.infer<typeof KurBilgisiSemasi>;

/** Ödenmiş döviz alacağının TL tahsilatı (kesit v6 yansıması): alınan TL, kur, bülten günü ve kaynak. */
export const OdemeTahsilatiSemasi = z.strictObject({
  tutarKurus: z.int().min(1), paraBirimi: z.literal('TRY'), kurE4: KurE4Semasi, kurGunu: Gun, kaynak: DovizKuruKaynagiSemasi,
});
export type OdemeTahsilati = z.infer<typeof OdemeTahsilatiSemasi>;

/** Alınan TL'nin döviz karşılığı (kuruş/sent): (tl × 10^4 + kur / 2) / kur, tamsayı. */
export function karsilikKurus(tlKurus: number, kurE4: number): number {
  const kur = BigInt(kurE4);
  return Number((BigInt(tlKurus) * BigInt(KUR_OLCEK) + kur / 2n) / kur);
}

/** Döviz tutarının TL karşılığı (kuruş): (tutar × kur + 5000) / 10^4, tamsayı. */
export function tlKarsiligi(tutarKurus: number, kurE4: number): number {
  return Number((BigInt(tutarKurus) * BigInt(kurE4) + BigInt(KUR_OLCEK / 2)) / BigInt(KUR_OLCEK));
}

// RPC.
export const KurSatiriSemasi = z.strictObject({
  para: DovizParaSemasi, gun: Gun, kaynak: DovizKuruKaynagiSemasi, kurE4: KurE4Semasi, cekildiAt: GozlemZamaniSemasi,
});
export const KurListeParamsSemasi = z.strictObject({ limit: z.int().min(1).max(KUR_LISTE_AZAMI).optional() });
/** Yeni günden eskiye; `sonBasariliGun`: son başarılı TCMB çekiminin günü. */
export const KurListeSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  kurlar: z.array(KurSatiriSemasi).max(KUR_LISTE_AZAMI),
  sonBasariliGun: Gun.nullable(),
});
export type KurSatiri = z.infer<typeof KurSatiriSemasi>;
export type KurListeParams = z.infer<typeof KurListeParamsSemasi>;
export type KurListeSonucu = z.infer<typeof KurListeSonucuSemasi>;

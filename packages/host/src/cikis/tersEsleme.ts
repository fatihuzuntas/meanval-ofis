// Kayıt modu ters eşlemesi (D8 sahne.ts:98): `sahne.yerlesim` çıkışta sunum()'dan geçtiği için 3B sahne
// ve panolar proje kimliği yerine takma adı ("Proje 1") geri gönderir. Yalnız listelenen metot ve
// alanlarda değer gerçek kimliğe çevrilir. Sözlük varlık başına tekil takma ad verir (sozluk.ts, D9
// tersEsleme.ts:21): elle "Proje 1" adı verilen proje ile otomatik "Proje 1" çakışmaz, takma ad başka
// projeye çözülmez. Sözlük dışı kimliğin (ör. uzak depo) sahnedeki opak takma adı ("proje-1") da çözülür.
// Bulunan kimliği işleyici yine doğrular (kimlik değilse istek reddedilir).
import type { KayitModu } from './kayitModu.js';
import type { OpakTur } from './opakAd.js';

/** Metot → takma ad taşıyabilen kimlik alanları. */
export const TERS_ESLEMELI_ALANLAR: Readonly<Record<string, readonly string[]>> = {
  'proje.durumDegistir': ['projeId'],
};

/** Alanın opak takma ad türü (sahne sunumu ile aynı). */
const OPAK_ALAN_TURU: Readonly<Record<string, OpakTur>> = { projeId: 'proje' };

export function takmaAdiCoz(deger: string, mod: KayitModu, tur?: OpakTur): string | undefined {
  let sozluk: Readonly<Record<string, string>>;
  try {
    sozluk = mod.takmaAdlar();
  } catch {
    return undefined;
  }
  // Gerçek kimlik zaten geçerliyse (sözlükte anahtar) olduğu gibi kalır.
  if (Object.hasOwn(sozluk, deger)) return undefined;
  // Takma ad tek varlığa aittir; o varlığın ilk anahtarı kimliğidir (kimlik ad ve klasörden önce eklenir).
  const gercek = Object.entries(sozluk).find(([, takma]) => takma === deger)?.[0];
  return gercek ?? (tur === undefined ? undefined : mod.opakCoz(tur, deger));
}

/** İstek parametrelerinde takma adı gerçek kimliğe çevirir (yalnız mod açıkken; yeni nesne döner). */
export function parametreleriCoz(metot: string, params: unknown, mod: KayitModu): unknown {
  const alanlar = TERS_ESLEMELI_ALANLAR[metot];
  if (alanlar === undefined || !mod.acik || typeof params !== 'object' || params === null || Array.isArray(params)) return params;
  const sonuc: Record<string, unknown> = { ...(params as Record<string, unknown>) };
  for (const alan of alanlar) {
    const d = sonuc[alan];
    if (typeof d !== 'string') continue;
    const gercek = takmaAdiCoz(d, mod, OPAK_ALAN_TURU[alan]);
    if (gercek !== undefined) sonuc[alan] = gercek;
  }
  return sonuc;
}

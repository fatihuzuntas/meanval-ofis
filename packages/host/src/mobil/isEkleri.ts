// Telefondan gelen fotoğraf parçaları (`is.ek`): masaüstü `ek.yukle` ile aynı ek deposuna yazılır (sıra,
// sihirli bayt, 0600, kayıt modu reddi oradadır). İş/yanıt gelince ek kimlikleri Mac kimliğine çevrilip tamlık denetlenir.
import { b64d, EK_TEL_PARCA_BAYT, type TelYuk } from '@ofis/mobil-protokol';
import type { EkServisi } from '../ekler/servis.js';
import type { IslemSonucu } from './gelen.js';

type IsEk = Extract<TelYuk, { tur: 'is.ek' }>;

export type IsEkDeposu = Pick<EkServisi, 'yukle' | 'yuklemeleriDogrula' | 'birak'>;

export const EK_ULASMADI = 'Fotoğraflar Mac\'e ulaşmadı; yeniden gönder.';

/** Telefon kimliği `-`/`_` ile başlayabilir; depo ilk karakterde harf/rakam ister. */
export function macEkKimligi(telId: string): string {
  return `cep-${telId}`;
}

function hataKodu(hata: unknown): string | undefined {
  const kod = (hata as { kod?: unknown } | null)?.kod;
  return typeof kod === 'string' ? kod : undefined;
}

/** Tek parça: depoya yazılır. Son parçada görsel değilse depo reddeder (`ek_bicimi`). */
export async function isEkYaz(depo: IsEkDeposu | null, yuk: IsEk): Promise<IslemSonucu> {
  if (depo === null) return { durum: 'ret', kod: 'desteklenmiyor' };
  let bayt: Uint8Array;
  try {
    bayt = b64d(yuk.veri);
  } catch {
    return { durum: 'ret', kod: 'gecersiz_yuk' };
  }
  if (bayt.length === 0 || bayt.length > EK_TEL_PARCA_BAYT) return { durum: 'ret', kod: 'gecersiz_yuk' };
  try {
    await depo.yukle({ ekId: macEkKimligi(yuk.ekId), sira: yuk.sira, toplam: yuk.toplam, b64: Buffer.from(bayt).toString('base64') });
  } catch (hata) {
    const kod = hataKodu(hata);
    if (kod === 'kayit_modu') return { durum: 'ret', kod: 'kayit_modu' };
    if (kod !== undefined && (kod.startsWith('ek_') || kod === 'gecersiz_istek')) {
      return { durum: 'ret', kod: 'gecersiz_yuk', mesaj: 'Fotoğraf Mac\'te kabul edilmedi; yeniden seç ve gönder.' };
    }
    return { durum: 'belirsiz', kod: 'belirsiz' };
  }
  return { durum: 'tamam' };
}

/** İş/yanıt ekleri: hepsi tamamlanmış ve bağlanmamış olmalı; Mac kimlikleri ya da ret sonucu döner. */
export function isEkleriCoz(depo: IsEkDeposu | null, telIds: readonly string[]): { ids: string[] } | { ret: IslemSonucu } {
  if (depo === null) return { ret: { durum: 'ret', kod: 'desteklenmiyor' } };
  const ids = telIds.map(macEkKimligi);
  try {
    depo.yuklemeleriDogrula(ids);
  } catch (hata) {
    if (hataKodu(hata) === 'kayit_modu') return { ret: { durum: 'ret', kod: 'kayit_modu' } };
    return { ret: { durum: 'ret', kod: 'gecersiz_yuk', mesaj: EK_ULASMADI } };
  }
  return { ids };
}

/** Reddedilen iş/yanıtın bağlanmamış fotoğrafları hemen silinir (24 saatlik temizliği beklemez). */
export function isEkleriBirak(depo: IsEkDeposu | null, telIds: readonly string[] | undefined): void {
  if (depo === null || telIds === undefined || telIds.length === 0) return;
  try {
    depo.birak(telIds.map(macEkKimligi));
  } catch {
    // Temizlik başarısızsa süreli temizlik (ekler/servis.ts) siler.
  }
}

// Netleştirme kartı yük bütçesi: masaüstü IPC çerçevesi 1 MiB'ta keser. Üye ve ilgili listeleri sözleşme
// sınırına (100 / 50) ve bayt bütçesine inene dek sondan kırpılır; kırpıldıysa `uyeKirpildi` işaretlenir.
// Önizleme ve yazım tam üye listesiyle çalışır; kırpma yalnız RPC yanıtındadır.
import type { NetlestirmeKarti } from '@ofis/contracts';

/** Zarf ve kaçış payı bırakan bayt bütçesi (`kesif.liste`, `musteri.detay` ile aynı). */
export const NETLESTIRME_KART_BAYT_BUTCESI = 700_000;
export const NETLESTIRME_KART_UYE_AZAMI = 100;
const ILGILI_AZAMI = 50;

const baytBoyu = (d: unknown): number => Buffer.byteLength(JSON.stringify(d), 'utf8');

export function kartiSigdir(kart: NetlestirmeKarti, butce = NETLESTIRME_KART_BAYT_BUTCESI): NetlestirmeKarti {
  if (kart.uyeler.length <= NETLESTIRME_KART_UYE_AZAMI && kart.ilgiliOlabilir.length <= ILGILI_AZAMI && baytBoyu(kart) <= butce) {
    return kart;
  }
  const uyeler = kart.uyeler.slice(0, NETLESTIRME_KART_UYE_AZAMI);
  const ilgiliOlabilir = kart.ilgiliOlabilir.slice(0, ILGILI_AZAMI);
  let toplam = baytBoyu({ ...kart, uyeler, ilgiliOlabilir, uyeKirpildi: true });
  while (toplam > butce && (uyeler.length > 1 || ilgiliOlabilir.length > 0)) {
    const atilan = ilgiliOlabilir.length > 0 ? ilgiliOlabilir.pop() : uyeler.pop();
    toplam -= baytBoyu(atilan) + 1;
  }
  return { ...kart, uyeler, ilgiliOlabilir, uyeKirpildi: true };
}

/** `kart` alanı taşıyan RPC sonucunu bütçeye sığdırır; diğer sonuçlar aynen döner. */
export function kartliSonucuSigdir(sonuc: unknown): unknown {
  if (typeof sonuc !== 'object' || sonuc === null || !('kart' in sonuc)) return sonuc;
  const kart = (sonuc as { kart: NetlestirmeKarti | null }).kart;
  return kart === null ? sonuc : { ...sonuc, kart: kartiSigdir(kart) };
}

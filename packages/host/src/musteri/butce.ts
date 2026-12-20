// `musteri.liste`, `musteri.detay` ve `musteri.finansDokumu` yük bütçesi: masaüstü IPC çerçevesi 1 MiB'ta keser; satır sayısı sınırı
// uzun metinlerde yetmez. Bütçe aşılırsa dizilerin sonundan eleman atılır ve `kirpildi` işaretlenir.
import type { MusteriDetaySonucu, MusteriFinansDokumuSonucu, MusteriListeSonucu } from '@ofis/contracts';

/** Zarf ve kaçış payı bırakan bayt bütçesi (`kesif.liste` ile aynı). */
export const MUSTERI_YANIT_BAYT_BUTCESI = 700_000;

/** İlk turda ödeme, teklif, hizmet ve faturadan en az kalacak kayıt sayısı. */
const DETAY_TABANI = [100, 50, 100, 50] as const;

/** Dökümde tahsilat, yenileme ve alacaktan ilk turda en az kalacak kayıt sayısı. */
const DOKUM_TABANI = [50, 200, 300] as const;

const baytBoyu = (d: unknown): number => Buffer.byteLength(JSON.stringify(d), 'utf8');

/**
 * Toplam bütçeye inene dek dizilerin sonundan dönüşümlü birer eleman atar (diziler yerinde kısalır).
 * `taban[i]`: o diziden bu turda en az kaç eleman kalacağı. Kalan toplam döner.
 */
export function sirayiKirp(diziler: readonly unknown[][], taban: readonly number[], baslangic: number, butce: number): number {
  let toplam = baslangic;
  const atilabilir = (i: number): boolean => (diziler[i]?.length ?? 0) > (taban[i] ?? 0);
  while (toplam > butce && diziler.some((_, i) => atilabilir(i))) {
    for (const [i, d] of diziler.entries()) {
      if (toplam <= butce) return toplam;
      if (atilabilir(i)) toplam -= baytBoyu(d.pop()) + 1;
    }
  }
  return toplam;
}

export function listeyiSigdir(s: MusteriListeSonucu, butce = MUSTERI_YANIT_BAYT_BUTCESI): MusteriListeSonucu {
  if (baytBoyu(s) <= butce) return s;
  const musteriler = [...s.musteriler];
  sirayiKirp([musteriler], [0], baytBoyu({ ...s, kirpildi: true }), butce);
  return { ...s, musteriler, kirpildi: true };
}

/** Önce her diziden birkaç kayıt kalacak biçimde dönüşümlü atar, yetmezse tabansız; açık ödemeler sıranın başında. */
export function detayiSigdir(s: MusteriDetaySonucu, butce = MUSTERI_YANIT_BAYT_BUTCESI): MusteriDetaySonucu {
  if (baytBoyu(s) <= butce) return s;
  const odemeler = [...s.odemeler];
  const teklifler = [...s.teklifler];
  const hizmetler = [...s.hizmetler];
  const faturalar = [...(s.faturalar ?? [])];
  const diziler = [odemeler, teklifler, hizmetler, faturalar];
  const kalan = sirayiKirp(diziler, DETAY_TABANI, baytBoyu({ ...s, kirpildi: true }), butce);
  sirayiKirp(diziler, [0, 0, 0, 0], kalan, butce);
  return { ...s, odemeler, teklifler, hizmetler, ...(s.faturalar === undefined ? {} : { faturalar }), kirpildi: true };
}

/**
 * Sırayla kırpar: önce tahsilat, sonra yenileme, en son açık alacak tabanına iner; yetmezse aynı sırayla tabansız.
 * Bir dizi bitmeden sonrakine geçilmez. Toplamlar değişmez.
 */
export function dokumuSigdir(s: MusteriFinansDokumuSonucu, butce = MUSTERI_YANIT_BAYT_BUTCESI): MusteriFinansDokumuSonucu {
  if (baytBoyu(s) <= butce) return s;
  const tahsilatlar = [...s.tahsilatlar];
  const yenilemeler = [...s.yenilemeler];
  const alacaklar = [...s.alacaklar];
  const diziler = [tahsilatlar, yenilemeler, alacaklar];
  let kalan = baytBoyu({ ...s, kirpildi: true });
  for (const taban of [DOKUM_TABANI, [0, 0, 0]]) {
    for (const [i, d] of diziler.entries()) kalan = sirayiKirp([d], [taban[i] ?? 0], kalan, butce);
  }
  return { ...s, tahsilatlar, yenilemeler, alacaklar, kirpildi: true };
}

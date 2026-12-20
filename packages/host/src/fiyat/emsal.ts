// Emsal kuralı (saf): yalnız müşterinin kabul ettiği, tek kalemli, asgari bedel, aciliyet ve paket indirimi
// uygulanmamış kararlar.
// Birim = onaylanan ÷ adet. Karar yılı katalogun `bazYil`'i değilse `yilCarpanlari` ile taşınır; çarpan yoksa
// örnek sayılmaz. Çok kalemli kararlar, reddedilenler ve taksitler emsal değildir.
import type {
  DuzeltmeEtiketi, FiyatGirdisi, FiyatKarariDurumu, FiyatTeklifi, Karmasiklik, KalemKodu, Katalog, MusteriSonucu,
} from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import { bolYuvarla, carpBol, medyan } from './sayi.js';

export interface FiyatKarariKaydi {
  ref: string;
  musteriId: string;
  ustTeklifId: string | null;
  katalogSurumu: number;
  kapsamKaynagi: 'model' | 'form';
  girdi: FiyatGirdisi;
  sonuc: FiyatTeklifi;
  paraBirimi: string;
  onerilenKurus: number;
  onaylananKurus: number | null;
  duzeltmeEtiketi: DuzeltmeEtiketi | null;
  durum: FiyatKarariDurumu;
  oneriId: number | null;
  teklifId: string | null;
  musteriSonucu: MusteriSonucu | null;
  olusturmaAt: number;
  kararAt: number | null;
  sonucAt: number | null;
}

export interface EmsalOrnegi {
  kalem: KalemKodu;
  karmasiklik: Karmasiklik;
  /** `bazYil`'e taşınmış birim. */
  birimKurus: number;
  ref: string;
}

export function emsalOrnekleri(kararlar: readonly FiyatKarariKaydi[], katalog: Katalog): EmsalOrnegi[] {
  return kararlar.flatMap((k) => {
    const kalem = k.girdi.kalemler[0];
    if (k.musteriSonucu !== 'kabul' || k.onaylananKurus === null || k.girdi.kalemler.length !== 1 || kalem === undefined
      || k.girdi.acil || k.sonuc.asgariUygulandi || k.duzeltmeEtiketi === 'paket_indirimi'
      || k.paraBirimi !== katalog.paraBirimi) return [];
    const yil = istanbulGunu(k.kararAt ?? k.olusturmaAt).slice(0, 4);
    const carpan = yil === String(katalog.bazYil) ? 10_000 : katalog.yilCarpanlari[yil];
    if (carpan === undefined) return [];
    // Ara çarpım bigint: güvenli tamsayıyı aşan örnek sayılmaz (hesap durmaz).
    const birim = carpBol(bolYuvarla(k.onaylananKurus, kalem.adet), carpan, 10_000);
    return birim !== null && birim > 0 ? [{ kalem: kalem.kalem, karmasiklik: kalem.karmasiklik, birimKurus: birim, ref: k.ref }] : [];
  });
}

export function emsalMedyani(
  ornekler: readonly EmsalOrnegi[], kalem: KalemKodu, karmasiklik: Karmasiklik,
): { adet: number; medyanKurus: number | null } {
  const birimler = ornekler.filter((o) => o.kalem === kalem && o.karmasiklik === karmasiklik).map((o) => o.birimKurus);
  return { adet: birimler.length, medyanKurus: medyan(birimler) };
}

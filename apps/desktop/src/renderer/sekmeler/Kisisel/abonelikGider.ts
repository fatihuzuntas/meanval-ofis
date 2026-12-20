// "Ödendi" sonrası tek tık gider yazımı için saf parametre kurucu (kfinans.kaydet gövdesi).
import { KfinansKaydetSemasi, KfinansVeriSemasi, type KfinansKaydet, type VadeKalemi } from '@ofis/contracts';

/** Tutarsız ya da şemaya uymayan kalemde null döner (düğme çıkmaz). */
export function giderParametreleri(k: VadeKalemi, ad: string, tarih: string): KfinansKaydet | null {
  if (k.tutar === undefined) return null;
  const bag = KfinansVeriSemasi.shape.billId.safeParse(k.kaynakId);
  const aday = {
    tarih, yon: 'gider', tutarKurus: k.tutar.kurus, paraBirimi: k.tutar.paraBirimi, kategori: 'Abonelik',
    odeyenKurum: k.kurum, karsiTaraf: ad.slice(0, 200), not: null, billId: bag.success ? bag.data : null,
  };
  const s = KfinansKaydetSemasi.safeParse(aday);
  return s.success ? s.data : null;
}

// `fatura.kuyruk` gövdesi: süzgeç, satır sınırı ve IPC bayt bütçesi. Özet, sınıf süzgecinden önce (müşteri
// süzgecinden sonra) hesaplanır ki şerit bütün sınıfları göstersin. Kayıt modunda gövde boş ve `gizli`.
import { FATURA_KUYRUK_AZAMI, type FaturaKuyrukParams, type FaturaKuyrukSatiri, type FaturaKuyrukSonucu } from '@ofis/contracts';
import { MUSTERI_YANIT_BAYT_BUTCESI, sirayiKirp } from '../musteri/butce.js';
import { faturaOzeti } from './kuyruk.js';

export const GIZLI_FATURA_KUYRUGU: FaturaKuyrukSonucu = {
  gizli: true, hazir: false, kesitAt: null, cekildiAt: null, ozet: [], satirlar: [],
};

interface Meta { hazir: boolean; kesitAt: number | null; cekildiAt: number | null }

export function kuyrukGorunumu(tumu: readonly FaturaKuyrukSatiri[], p: FaturaKuyrukParams, m: Meta): FaturaKuyrukSonucu {
  const musteride = p.musteriId === undefined ? tumu : tumu.filter((s) => s.musteriId === p.musteriId);
  const secili = p.sinif === undefined ? musteride : musteride.filter((s) => s.sinif === p.sinif);
  const satirlar = secili.slice(0, FATURA_KUYRUK_AZAMI);
  const sonuc: FaturaKuyrukSonucu = {
    gizli: false, ...m, ozet: faturaOzeti(musteride), satirlar,
    ...(secili.length > FATURA_KUYRUK_AZAMI ? { kirpildi: true as const } : {}),
  };
  const boyut = Buffer.byteLength(JSON.stringify(sonuc), 'utf8');
  if (boyut <= MUSTERI_YANIT_BAYT_BUTCESI) return sonuc;
  sirayiKirp([satirlar], [], boyut + 20, MUSTERI_YANIT_BAYT_BUTCESI);
  return { ...sonuc, kirpildi: true };
}

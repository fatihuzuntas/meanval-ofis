// Faturalı işte yalnız gösterilen KDV satırı: tutarlar KDV hariç saklanır ve gönderilir. Oran baz puan; KDV tutarı
// yarım yukarı yuvarlanır (tamsayı kuruş, kayan nokta yok).
import { paraMetni } from '../../ortak/bicim.js';
import { yuzdeMetni } from '../finans/kalibrasyonFormu.js';

export function kdvKurusu(netKurus: number, bp: number): number {
  return Number((BigInt(netKurus) * BigInt(bp) * 2n + 10_000n) / 20_000n);
}

/** "+KDV %20: … · Toplam: …"; oran ya da tutar yoksa null (satır görünmez). */
export function kdvSatiri(netKurus: number | null, bp: number | null | undefined, para: string): string | null {
  if (netKurus === null || bp == null) return null;
  const kdv = kdvKurusu(netKurus, bp);
  return `+KDV %${yuzdeMetni(bp)}: ${paraMetni(kdv, para)} · Toplam: ${paraMetni(netKurus + kdv, para)}`;
}

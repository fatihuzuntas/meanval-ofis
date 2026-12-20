// Ekranların `yetenek.liste` isteği: `tazele` ile (24 saatlik sıfır token yoklama). Eski host alanı tanımazsa
// (`gecersiz_istek`) ya da vekil süresi dolarsa (`zaman_asimi`) eldeki kayıt `{}` ile bir kez istenir.
import { YetenekListeSonucuSemasi, type YetenekListeSonucu } from '@ofis/contracts';
import type { RpcIstemcisi, Sonuc } from '../../durum/istemci.js';

const YEDEK_KODLAR: ReadonlySet<string> = new Set(['gecersiz_istek', 'zaman_asimi']);

export async function yetenekListesiIste(istemci: Pick<RpcIstemcisi, 'cagir'>): Promise<Sonuc<YetenekListeSonucu> | null> {
  const s = await istemci.cagir('yetenek.liste', { tazele: true }, YetenekListeSonucuSemasi);
  if (s === null || s.ok || !YEDEK_KODLAR.has(s.kod)) return s;
  return istemci.cagir('yetenek.liste', {}, YetenekListeSonucuSemasi);
}

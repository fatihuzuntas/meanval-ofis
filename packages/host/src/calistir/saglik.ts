// Sağlık yoklaması (plan §5.3): yalnız loopback, yalnız fetchSarmal üzerinden, sırsız.
import type { CalistirProfili, ProcDurum } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import { sonSatirlar } from './log.js';

/** `true` → herhangi bir HTTP yanıtı alındı. */
export type HttpYoklayici = (port: number, yol: string) => Promise<boolean>;

export const HAZIRLIK_ARASI_MS = 2_000;
export const SAGLIK_ARASI_MS = 30_000;
export const VARSAYILAN_ZAMAN_ASIMI_SN = 90;

/** fetchSarmal ile loopback yoklayıcı: önce 127.0.0.1, sonra [::1] (localhost'a bağlanan çerçeveler). */
export function fetchYoklayici(ag: Pick<FetchSarmal, 'cagir'>, zamanAsimiMs = 1_500): HttpYoklayici {
  return async (port, yol) => {
    const yolTemiz = yol.startsWith('/') ? yol : `/${yol}`;
    for (const ana of ['127.0.0.1', '[::1]']) {
      try {
        const yanit = await ag.cagir(`http://${ana}:${port}${yolTemiz}`, { yontem: 'GET', zamanAsimiMs });
        await yanit.body?.cancel().catch(() => undefined);
        return true;
      } catch {
        // sıradaki adres
      }
    }
    return false;
  };
}

export interface SaglikGozlemi {
  durum: ProcDurum;
  /** Hazırlık işareti (HTTP yanıtı, log deseni ya da süreç yaşıyor) görüldü mü. */
  isaret: boolean;
  /** Başlangıçtan beri geçen süre (ms). */
  gecenMs: number;
  zamanAsimiSn: number;
}

/** Durum geçişi: basliyor → hazir → saglikli | yanitsiz (plan §5.3). Otomatik yeniden başlatma yok. */
export function sonrakiDurum(g: SaglikGozlemi): ProcDurum {
  if (g.durum === 'durdu' || g.durum === 'coktu') return g.durum;
  if (g.durum === 'basliyor') {
    if (g.isaret) return 'hazir';
    return g.gecenMs > g.zamanAsimiSn * 1000 ? 'yanitsiz' : 'basliyor';
  }
  return g.isaret ? 'saglikli' : 'yanitsiz';
}

/** Bir sonraki yoklamaya kadar bekleme. */
export function yoklamaArasi(durum: ProcDurum, ara = { hazirlik: HAZIRLIK_ARASI_MS, saglik: SAGLIK_ARASI_MS }): number {
  return durum === 'basliyor' || durum === 'sahipsiz' ? ara.hazirlik : ara.saglik;
}

/** UI portu: atanan port dinleniyorsa o, yoksa gerçekten dinlenen ilk port, o da yoksa atanan. */
export function gosterilenPort(atanan: number | null, dinlenen: readonly number[]): number | null {
  if (atanan !== null && dinlenen.includes(atanan)) return atanan;
  return dinlenen[0] ?? atanan;
}

/** Hazırlık işareti: HTTP yanıtı, log deseni ya da (ikisi de yoksa) süreç yaşıyor. Log okuma hatası fırlatabilir. */
export async function hazirMi(
  yokla: HttpYoklayici, profil: CalistirProfili | null, port: number | null, logYolu: string,
): Promise<boolean> {
  const desen = profil?.hazir?.log;
  const http = profil?.hazir?.http ?? (desen === undefined && port !== null ? '/' : undefined);
  if (http !== undefined && port !== null) return yokla(port, http);
  if (desen !== undefined) return (await sonSatirlar(logYolu, 400)).satirlar.some(s => s.includes(desen));
  return true; // HTTP'siz profil: süreç yaşıyor
}

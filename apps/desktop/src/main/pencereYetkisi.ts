// Köprü çağrısını yapan pencerenin rolü (ana / ayrık terminal) ve ayrık pencerenin dar izin listesi.
// Saf: Electron'u yalnız tip olarak bilir; yalnız iki pencerenin ana çerçevesi ve izinli kaynak geçer.
import type { WebContents } from 'electron';
import type { PencereTuru } from '../ortak/kopru.js';
import { gondericiIzinliMi, type IzinliKaynak } from './kopruDogrulama.js';

/** IPC olayının burada gereken yüzü (test dikişi). */
export interface YetkiOlayi {
  readonly sender: unknown;
  readonly senderFrame: { readonly url: string } | null;
}

/**
 * Ayrık terminal penceresinin çağırabileceği terminal dışı metotlar: `ofis.durum` (kayıt modu ve
 * bağlam), `ek.yukle` (terminale görsel eki), `proje.pano` ("+" menüsünün proje listesi), `kaynak.durum`
 * (bellek/disk şeridi ve bellek onayı; kişisel veri yok).
 */
const TERMINAL_PENCERESI_METOTLARI: ReadonlySet<string> = new Set(['ofis.durum', 'ek.yukle', 'proje.pano', 'kaynak.durum']);

function sahibiMi(olay: YetkiOlayi, wc: WebContents | null, izinli: IzinliKaynak): boolean {
  const cerceve = olay.senderFrame;
  if (wc === null || olay.sender !== wc || cerceve === null || cerceve !== wc.mainFrame) return false;
  return gondericiIzinliMi(cerceve.url, izinli);
}

/** Gönderen ana pencerenin ya da ayrık terminal penceresinin izinli ana çerçevesi değilse null. */
export function pencereRolu(
  olay: YetkiOlayi,
  ana: WebContents | null,
  terminal: WebContents | null,
  izinli: IzinliKaynak,
): PencereTuru | null {
  if (sahibiMi(olay, ana, izinli)) return 'ana';
  if (sahibiMi(olay, terminal, izinli)) return 'terminal';
  return null;
}

/** Ayrık pencere yalnız `terminal.*` ve dar terminal dışı listeyi çağırabilir. */
export function terminalPenceresiCagirabilirMi(method: string): boolean {
  return method.startsWith('terminal.') || TERMINAL_PENCERESI_METOTLARI.has(method);
}

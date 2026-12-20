// Tam ekran değişimini renderer'a iter: macOS tam ekranında trafik ışıkları gizlenir, üst bar dolgusu kalkar.
// `@media (display-mode: fullscreen)` Electron'un yerel macOS tam ekranında güvenilir eşleşmediği için IPC.
import { KANALLAR, type PencereDurumu } from '../ortak/kopru.js';

/** BrowserWindow'un burada gereken yüzü (test dikişi). */
export interface TamEkranPenceresi {
  on(olay: 'enter-full-screen' | 'leave-full-screen', dinleyici: () => void): unknown;
  readonly webContents: { isDestroyed(): boolean; send(kanal: string, durum: PencereDurumu): void };
}

/** Tam ekrana giriş/çıkışta `pencereDurumu` kanalına yeni durumu gönderir. */
export function tamEkranBagla(p: TamEkranPenceresi): void {
  const it = (tamEkran: boolean): void => {
    if (!p.webContents.isDestroyed()) p.webContents.send(KANALLAR.pencereDurumu, { tamEkran });
  };
  p.on('enter-full-screen', () => it(true));
  p.on('leave-full-screen', () => it(false));
}

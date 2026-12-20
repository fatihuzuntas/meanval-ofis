// Renderer gezinme kilidi (plan §8.4): tüm dış gezinme, yönlendirme, yeni pencere ve webview reddedilir;
// renderer kaynaklı hiçbir URL `shell.openExternal` ile sistem tarayıcısına aktarılmaz.
import { gondericiIzinliMi, type IzinliKaynak } from './kopruDogrulama.js';

export interface GezinmeOlayi {
  readonly url: string;
  preventDefault(): void;
}

export interface EngellenebilirOlay {
  preventDefault(): void;
}

export interface GezinmeWebContents {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
  on(event: 'will-navigate', listener: (olay: GezinmeOlayi) => void): unknown;
  on(event: 'will-redirect', listener: (olay: GezinmeOlayi) => void): unknown;
  on(event: 'will-attach-webview', listener: (olay: EngellenebilirOlay) => void): unknown;
}

/** Her webContents için: yeni pencere yok, uygulama dışına gezinme/yönlendirme yok, webview yok. */
export function gezinmeKilidiKur(wc: GezinmeWebContents, izinli: IzinliKaynak): void {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (olay) => {
    // Yalnız kendi sayfamızın yeniden yüklenmesi serbest; gerisi dış açma olmadan düşürülür.
    if (!gondericiIzinliMi(olay.url, izinli)) olay.preventDefault();
  });
  wc.on('will-redirect', (olay) => {
    if (!gondericiIzinliMi(olay.url, izinli)) olay.preventDefault();
  });
  wc.on('will-attach-webview', (olay) => olay.preventDefault());
}

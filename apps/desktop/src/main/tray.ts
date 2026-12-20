// Tray, Electron yüzü (v4 §27.0): pencere kapalıyken de uygulamayı ve bildirim yolunu canlı tutar.
// Menü mantığı `yasam.ts`'tedir; burada yalnız Electron nesneleri vardır.
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import { TRAY_SIMGESI_PNG_BASE64 } from './trayIkon.js';
import { TRAY_ARACI_IPUCU, trayEylemiUygula, trayMenusu, type TrayIslemleri, type TrayOgesi } from './yasam.js';

export interface TrayKurSecenekleri {
  islemler: Omit<TrayIslemleri, 'oturumAcilisiAyarla'>;
  gunluk: (mesaj: string) => void;
}

function oturumAcilisiOku(): boolean | null {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return null;
  }
}

function sablon(ogeler: readonly TrayOgesi[], uygula: (o: Extract<TrayOgesi, { eylem: string }>, isaretli?: boolean) => void): MenuItemConstructorOptions[] {
  return ogeler.map((o): MenuItemConstructorOptions => {
    if (o.tur === 'ayirac') return { type: 'separator' };
    if (o.tur === 'onay') return { label: o.etiket, type: 'checkbox', checked: o.isaretli, click: (oge) => uygula(o, oge.checked) };
    return { label: o.etiket, click: () => uygula(o) };
  });
}

/** Tray'i kurar; dönen: kaldırıcı. Menü her açılışta güncel oturum açılış durumuyla yeniden kurulur. */
export function trayKur({ islemler, gunluk }: TrayKurSecenekleri): () => void {
  const simge = nativeImage.createFromBuffer(Buffer.from(TRAY_SIMGESI_PNG_BASE64, 'base64'), { scaleFactor: 2 });
  simge.setTemplateImage(true);
  const tray = new Tray(simge);
  tray.setToolTip(TRAY_ARACI_IPUCU);
  const tam: TrayIslemleri = {
    ...islemler,
    oturumAcilisiAyarla: (ac) => {
      app.setLoginItemSettings({ openAtLogin: ac });
      gunluk(`oturum açılış öğesi: ${ac ? 'açık' : 'kapalı'} (kullanıcı tray'den seçti)`);
    },
  };
  const menuKur = (): void => {
    const ogeler = trayMenusu({ oturumAcilisi: oturumAcilisiOku() });
    tray.setContextMenu(
      Menu.buildFromTemplate(
        sablon(ogeler, (o, isaretli) => {
          try {
            trayEylemiUygula(o.eylem, isaretli, tam);
          } catch (hata) {
            gunluk(`tray eylemi başarısız: ${hata instanceof Error ? hata.message : 'bilinmiyor'}`);
          }
          menuKur();
        }),
      ),
    );
  };
  menuKur();
  tray.on('click', () => islemler.ac());
  return () => {
    if (!tray.isDestroyed()) tray.destroy();
  };
}

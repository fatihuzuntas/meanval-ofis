// Electron main — ince (plan §3.1, §8.4): pencere, gezinme kilidi, izin reddi, CSP, tek örnek,
// host vekili. İş mantığı taşımaz, ofis.yaml okumaz; yalnız runtime.json (host'u başlatmak için).
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { IlanDurumSonucuSemasi } from '@ofis/contracts';
import { app, BrowserWindow, Notification, powerMonitor, session } from 'electron';
import { cspMetni, pencereIzniVerilirMi, type GelistirmeGevsetmesi } from '../ortak/csp.js';
import type { PencereTuru } from '../ortak/kopru.js';
import { PENCERE_TURU_ONEKI, PRELOAD_KAYNAK_ONEKI } from '../preload/dogrulama.js';
import { BILDIRIM_BASLIGI, bildirimKur } from './bildirim.js';
import { gezinmeKilidiKur } from './gezinmeKilidi.js';
import { hostBaslatici, hostGirisSurumu, hostGirisYolu } from './hostBaslatici.js';
import { hostuDurdur } from './hostDurdurucu.js';
import { HostSurumDenetcisi } from './hostSurumDenetimi.js';
import { HostVekili } from './hostVekili.js';
import { IlanHatirlatma, ilanHatirlatmaBagla } from './ilanHatirlatma.js';
import { kopruKur } from './kopru.js';
import { tamEkranBagla } from './pencereDurumu.js';
import { PENCERE_BASLIGI } from './sabitler.js';
import { TerminalKanali } from './terminalKanali.js';
import { TerminalBekleyenBildirimi } from './terminalBildirimi.js';
import { TerminalPenceresiYoneticisi, terminalPenceresiKopruKur } from './terminalPenceresi.js';
import { trayKur } from './tray.js';
import { UygulamaYasami, uyanincaYenidenBaglan } from './yasam.js';
import { betikOzetiGecerli, gelistirmeKokeniGecerli, type IzinliKaynak } from './kopruDogrulama.js';
import { istemciYollari } from './yollar.js';

const gelistirme = !app.isPackaged;

function gunluk(mesaj: string): void {
  console.log(`[main] ${mesaj}`);
}

/** Geliştirme sunucusu yalnız paketlenmemiş uygulamada ve yalnız yerel http ise kullanılır. */
function gelistirmeAyari(): GelistirmeGevsetmesi | null {
  const url = process.env['OFIS_RENDERER_URL'];
  if (!gelistirme || url === undefined || !gelistirmeKokeniGecerli(url)) return null;
  const ozet = process.env['OFIS_GELISTIRME_BETIK_OZETI'];
  return { koken: url, ...(ozet !== undefined && betikOzetiGecerli(ozet) ? { betikOzeti: ozet } : {}) };
}

const gelistirmeSunucusu = gelistirmeAyari();
const uygulamaYolu = app.getAppPath();
const rendererHtml = join(uygulamaYolu, 'dist', 'renderer', 'index.html');
const preloadYolu = join(uygulamaYolu, 'dist', 'preload', 'index.cjs');
const izinli: IzinliKaynak =
  gelistirmeSunucusu === null
    ? { tur: 'dosya', url: pathToFileURL(rendererHtml).href }
    : { tur: 'koken', koken: gelistirmeSunucusu.koken };
const preloadKaynakArg =
  izinli.tur === 'dosya'
    ? `${PRELOAD_KAYNAK_ONEKI}dosya:${izinli.url}`
    : `${PRELOAD_KAYNAK_ONEKI}koken:${izinli.koken}`;
const csp = cspMetni(gelistirmeSunucusu ?? undefined);

let pencere: BrowserWindow | null = null;
const yasam = new UygulamaYasami();
// Ayrık terminal penceresi: tek örnek, ana pencere kapanınca o da kapanır; mod yeniden açılışta hatırlanmaz.
const terminalPenceresi = new TerminalPenceresiYoneticisi(() => pencereAc('terminal'));

function oturumuKilitle(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, izin, cb) => cb(pencereIzniVerilirMi(izin)));
  ses.setPermissionCheckHandler((_wc, izin) => pencereIzniVerilirMi(izin));
  ses.webRequest.onHeadersReceived((ayrinti, cb) => {
    cb({ responseHeaders: { ...ayrinti.responseHeaders, 'Content-Security-Policy': [csp] } });
  });
}

// Üst bar yüksekliği kabuk.css `--ust-bar-yuk` ile aynı olmalı (test eşler); ışıklar (14px) dikeyde ortalanır.
const UST_BAR_YUKSEKLIK = 48;
const TRAFIK_ISIGI_YUKSEKLIK = 14;
const macGomuluIsiklar =
  process.platform === 'darwin'
    ? {
        titleBarStyle: 'hidden' as const,
        trafficLightPosition: { x: 20, y: Math.round((UST_BAR_YUKSEKLIK - TRAFIK_ISIGI_YUKSEKLIK) / 2) },
      }
    : {};

/** Ana ofis penceresi ya da ayrık terminal penceresi: aynı preload, sandbox, CSP ve gezinme kilidi. */
function pencereAc(tur: PencereTuru): BrowserWindow {
  const ana = tur === 'ana';
  const p = new BrowserWindow({
    width: ana ? 1280 : 1100,
    height: ana ? 800 : 750,
    show: false,
    title: PENCERE_BASLIGI,
    backgroundColor: '#14161a',
    // Ayrık pencerede standart macOS başlık çubuğu; trafik ışıkları yalnız ana pencerenin üst barına gömülü.
    ...(ana ? macGomuluIsiklar : {}),
    webPreferences: {
      preload: preloadYolu,
      additionalArguments: ana ? [preloadKaynakArg] : [preloadKaynakArg, `${PENCERE_TURU_ONEKI}terminal`],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      devTools: gelistirme,
    },
  });
  p.once('ready-to-show', () => {
    p.show();
    gunluk(ana ? 'pencere açıldı' : 'terminal penceresi açıldı');
  });
  if (ana) {
    p.on('closed', () => {
      if (pencere !== p) return;
      pencere = null;
      terminalPenceresi.kapat();
    });
    tamEkranBagla(p);
  }
  if (gelistirme) {
    p.webContents.on('console-message', (ayrinti) => gunluk(`renderer ${ayrinti.level}: ${ayrinti.message}`));
  }
  if (gelistirmeSunucusu === null) void p.loadFile(rendererHtml);
  else void p.loadURL(gelistirmeSunucusu.koken);
  return p;
}

/**
 * Kusur 30 / tur 4 bulgu 1: güncellemeden sonra eski detached host'a bağlanılırsa etkin koşu yokken host
 * yeniden başlatılır; varsa şerit kalır ve bir kez Mac bildirimi gösterilir.
 */
function surumDenetimiKur(vekili: HostVekili, giris: Parameters<typeof hostGirisYolu>[0], veri: string): HostSurumDenetcisi {
  const denetci = new HostSurumDenetcisi({
    vekili,
    beklenenSurum: () => hostGirisSurumu(hostGirisYolu(giris)),
    hostuDurdur: () => hostuDurdur({ pidYolu: join(veri, 'host.pid') }),
    gunluk,
    uyar: () => {
      if (!Notification.isSupported()) return;
      new Notification({
        title: BILDIRIM_BASLIGI,
        body: 'Arka planda eski sürüm host çalışıyor; koşular bitince Ofis’ten yeniden başlatın.',
      }).show();
    },
  });
  denetci.baslat();
  return denetci;
}

function baslat(): void {
  const yollar = istemciYollari({ gelistirme });
  gunluk(`veri dizini ${yollar.veri}; soket ${yollar.hostSock}`);
  const giris = { paketli: app.isPackaged, uygulamaYolu, kaynaklarYolu: process.resourcesPath };
  const vekili = new HostVekili({
    soketYolu: yollar.hostSock,
    tokenYolu: yollar.hostToken,
    hostuBaslat: hostBaslatici({ yollar, giris, gelistirme, gunluk }),
  });
  vekili.durumDinle((d) => gunluk(`bağlantı: ${d.durum}${'neden' in d ? ` (${d.neden})` : ''}${'mesaj' in d ? ` (${d.mesaj})` : ''}`));
  const hedef = () => pencere?.webContents ?? null;
  const terminalHedef = () => terminalPenceresi.wc();
  const odakta = (p: BrowserWindow | null): boolean => p !== null && !p.isDestroyed() && p.isFocused();
  // Bekleyen terminal bildirimi içeriksizdir: proje, komut ve hedef yazılmaz.
  const bekleyen = new TerminalBekleyenBildirimi({
    odakta: () => odakta(pencere) || BrowserWindow.getFocusedWindow()?.webContents === terminalHedef(),
    goster: () => {
      if (!Notification.isSupported()) return;
      new Notification({ title: BILDIRIM_BASLIGI, body: 'Terminalde bir oturum seni bekliyor' }).show();
    },
  });
  const terminalKanali = new TerminalKanali({
    soketYolu: yollar.hostSock,
    tokenYolu: yollar.hostToken,
    hedef,
    terminalHedef,
    izinli,
    bekleyen,
  });
  const hostSurum = surumDenetimiKur(vekili, giris, yollar.veri);
  const kopruBirak = kopruKur({
    vekili, izinli, hedef, terminalHedef, veri: yollar.veri, hostSurum, terminalKanali,
    tamEkran: () => pencere !== null && !pencere.isDestroyed() && pencere.isFullScreen(),
  });
  const terminalPenceresiBirak = terminalPenceresiKopruKur({ yonetici: terminalPenceresi, izinli, hedef });
  const bildirimBirak = bildirimKur({ vekili, gunluk, denemeGoster: process.env['OFIS_DENEME_BILDIRIMI'] === '1' });

  /** Pencere yoksa açar (tray, Dock, ikinci örnek); varsa öne getirir. */
  const pencereyiGoster = (): void => {
    if (pencere === null || pencere.isDestroyed()) {
      pencere = pencereAc('ana');
      return;
    }
    if (pencere.isMinimized()) pencere.restore();
    pencere.show();
    pencere.focus();
  };
  // İş taraması vadesi: Kullanıcı bilgisayar başındaysa (boşta değil, pencere odakta değil) içeriksiz bildirim.
  const ilanHatirlatma = new IlanHatirlatma({
    bagli: () => vekili.durum.durum === 'bagli',
    durumSor: async () => {
      const d = IlanDurumSonucuSemasi.parse((await vekili.cagir('ilan.durum', {})).result);
      return { vadesiGeldi: d.etkin && d.vadesiGeldi, sonraki: d.sonraki === null ? null : String(d.sonraki), suren: d.suren };
    },
    etkin: () => powerMonitor.getSystemIdleState(120) === 'active',
    odakta: () => pencere !== null && !pencere.isDestroyed() && pencere.isFocused(),
    goster: () => {
      if (!Notification.isSupported()) return undefined;
      let kapandi = false;
      const n = new Notification({ title: BILDIRIM_BASLIGI, body: 'İş taraması zamanı geldi' });
      n.on('click', () => {
        if (!kapandi) pencereyiGoster();
      });
      n.show();
      return {
        kapat: () => {
          kapandi = true;
          n.close();
        },
      };
    },
  });
  const ilanHatirlatmaBirak = ilanHatirlatmaBagla(ilanHatirlatma, vekili);
  const ilanZamanlayici = setInterval(() => void ilanHatirlatma.yokla(), 5 * 60_000);
  const trayBirak = trayKur({
    islemler: {
      ac: pencereyiGoster,
      cik: () => {
        yasam.cikisBasladi();
        app.quit();
      },
    },
    gunluk,
  });

  const uyanisDinle = (): void => {
    gunluk('sistem uyandı: kopuk soketler yeniden bağlanıyor');
    uyanincaYenidenBaglan(vekili, terminalKanali);
  };
  powerMonitor.on('resume', uyanisDinle);

  app.on('second-instance', pencereyiGoster);
  app.on('activate', pencereyiGoster);
  // Pencere kapanınca uygulama, host bağlantısı ve bildirim yolu yaşar (S11 açık 1); yalnız tray "Çık" / ⌘Q çıkar.
  app.on('window-all-closed', () => {
    if (yasam.tumPencerelerKapandi()) app.quit();
  });
  app.on('before-quit', () => {
    yasam.cikisBasladi();
    powerMonitor.off('resume', uyanisDinle);
    clearInterval(ilanZamanlayici);
    ilanHatirlatmaBirak();
    trayBirak();
    kopruBirak();
    terminalPenceresiBirak();
    bildirimBirak();
    terminalKanali.kapat();
    hostSurum.kapat();
    vekili.kapat();
  });

  pencere = pencereAc('ana');
  vekili.baslat();
  terminalKanali.baslat();
}

app.enableSandbox();
app.on('web-contents-created', (_olay, wc) => gezinmeKilidiKur(wc, izinli));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    oturumuKilitle();
    baslat();
  });
}

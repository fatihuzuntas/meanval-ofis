// Mac bildirimi, Electron yüzü (v4 §27.0 "Mac kanalı", §28.4; plan §8.5): host'tan `bildirim.mac`
// çerçevesi gelince eylem düğmeli `Notification` gösterir; tıklama → `bildirim.macSonuc`;
// `bildirim.macKapat` → `close()`. Desteklenmezse yedek: ekran kaydına girmeyen küçük pencere.
// Bu yol renderer'a açılmaz: çerçeveleri yalnız main tüketir, `bildirim.abone` köprüde yasaktır.
import { randomUUID } from 'node:crypto';
import { BrowserWindow, Notification, session, type Session } from 'electron';
import { MacCercevesiSemasi, type MacBildirimTuru, type MacSonucParams } from '@ofis/contracts';
import type { HostVekili } from './hostVekili.js';
import {
  BILDIRIM_BASLIGI,
  DENEME_METNI,
  EYLEM_SEMASI,
  MacBildirimYoneticisi,
  miniPencereHtml,
  type BildirimKapisi,
  type Kapatilabilir,
  type YerelGirdi,
  type YerelOlaylar,
  type MiniOlaylar,
} from './bildirimMantik.js';
import { MiniEylemKaydi } from './miniEylem.js';

export { BILDIRIM_BASLIGI, DENEME_METNI };

const MINI_BOLUM = 'ofis-mini';
const MINI_GENISLIK = 340;
const MINI_YUKSEKLIK = 150;

let miniOturum: Session | null = null;
const miniKayit = new MiniEylemKaydi();
const miniPencereler = new WeakSet<BrowserWindow>();
const ODAKTA_SUSTURULAN_TURLER: ReadonlySet<MacBildirimTuru> = new Set(['onay_bekliyor', 'gorev_bitti']);

/** Uygulama penceresi odaktayken yerel bildirim yerine `gosterildi` bildirilecek outboxId; yoksa null. */
export function odaktaSusturulacakOutboxId(ham: unknown, odakta: boolean): string | null {
  if (!odakta) return null;
  const c = MacCercevesiSemasi.safeParse(ham);
  if (!c.success || c.data.tur !== 'bildirim.mac') return null;
  return ODAKTA_SUSTURULAN_TURLER.has(c.data.yuk.tur) ? c.data.yuk.outboxId : null;
}

function pencereOdaktaMi(): boolean {
  try {
    const odakli = typeof BrowserWindow.getFocusedWindow === 'function' ? BrowserWindow.getFocusedWindow() : null;
    return odakli !== null && odakli !== undefined && !odakli.isDestroyed() && !miniPencereler.has(odakli);
  } catch {
    return false;
  }
}

/**
 * Yedek pencerenin ayrı oturumu: tüm izinler kapalı. `will-navigate` özel şemada tetiklenmezse
 * düğme bağlantısı `protocol.handle` ile yakalanır (S11 açık 2); yanıt boş 204, sayfa değişmez.
 */
function miniOturumu(): Session {
  if (miniOturum === null) {
    miniOturum = session.fromPartition(MINI_BOLUM);
    miniOturum.setPermissionRequestHandler((_wc, _izin, cb) => cb(false));
    miniOturum.setPermissionCheckHandler(() => false);
    miniOturum.protocol.handle(EYLEM_SEMASI.replace(':', ''), (istek) => {
      miniKayit.isle(istek.url);
      return new Response(null, { status: 204 });
    });
  }
  return miniOturum;
}

function yerelGoster(g: YerelGirdi, o: YerelOlaylar): Kapatilabilir {
  const n = new Notification({
    title: g.baslik,
    body: g.govde,
    silent: false,
    ...(g.eylemler.length > 0
      ? { actions: g.eylemler.map((e) => ({ type: 'button' as const, text: e.etiket })) }
      : {}),
  });
  n.on('show', () => o.gosterildi());
  n.on('click', () => o.tiklandi());
  n.on('action', (_olay, indeks) => {
    const e = g.eylemler[indeks];
    if (e !== undefined) o.eylem(e.id);
  });
  n.on('failed', () => o.basarisiz());
  n.show();
  return { kapat: () => n.close() };
}

function miniPencere(g: YerelGirdi, o: MiniOlaylar): Kapatilabilir {
  const p = new BrowserWindow({
    width: MINI_GENISLIK,
    height: MINI_YUKSEKLIK,
    show: false,
    title: BILDIRIM_BASLIGI,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    backgroundColor: '#1b1e24',
    webPreferences: {
      session: miniOturumu(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      webviewTag: false,
      javascript: false,
      spellcheck: false,
      devTools: false,
    },
  });
  // Ekran kaydına ve paylaşımına girmez (plan §8.5).
  miniPencereler.add(p);
  p.setContentProtection(true);
  const wc = p.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Düğmeler `ofis-eylem://<id>/<anahtar>` bağlantısıdır; gezinme her zaman engellenir, yalnız eylem okunur.
  const anahtar = randomUUID();
  miniKayit.kaydet(anahtar, o);
  p.once('closed', () => miniKayit.birak(anahtar));
  const gezinme = (olay: { preventDefault(): void; url: string }): void => {
    olay.preventDefault();
    miniKayit.isle(olay.url);
  };
  wc.on('will-navigate', gezinme);
  wc.on('will-frame-navigate', gezinme);
  wc.on('will-redirect', (olay) => olay.preventDefault());
  p.once('ready-to-show', () => p.show());
  void p.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(miniPencereHtml(g, anahtar))}`);
  return {
    kapat: () => {
      if (!p.isDestroyed()) p.close();
    },
  };
}

export const electronBildirimKapisi: BildirimKapisi = {
  destek: () => ({
    bildirim: Notification.isSupported(),
    // Eylem düğmesi yalnız macOS'ta; banner stilinde düğmeler gizli kalabilir, gövde tıklaması yedeğe düşer.
    eylemDugmesi: process.platform === 'darwin',
  }),
  yerelGoster,
  miniPencere,
};

export interface BildirimKurSecenekleri {
  vekili: HostVekili;
  gunluk: (mesaj: string) => void;
  /** Spike denemesi: bağlanınca bir kez "deneme" bildirimi gösterir (host'tan gelmiş gibi aynı yoldan). */
  denemeGoster?: boolean;
  kapi?: BildirimKapisi;
  /** Uygulama penceresi odakta mı (varsayılan: Electron odak denetimi). */
  odaktaMi?: () => boolean;
}

/** Host → main itme kanalını kurar: her bağlantıda `bildirim.abone`, çerçeveler yöneticiye. Dönen: kaldırıcı. */
export function bildirimKur({
  vekili,
  gunluk,
  denemeGoster = false,
  kapi = electronBildirimKapisi,
  odaktaMi = pencereOdaktaMi,
}: BildirimKurSecenekleri): () => void {
  const sonucGonder = async (p: MacSonucParams): Promise<void> => {
    await vekili.cagir('bildirim.macSonuc', p);
  };
  const yonetici = new MacBildirimYoneticisi({ kapi, sonucGonder, gunluk });
  const birakCerceve = vekili.mainCercevesiDinle((c) => {
    const susturulanId = odaktaSusturulacakOutboxId(c, odaktaMi());
    if (susturulanId !== null) {
      void sonucGonder({ outboxId: susturulanId, gosterildi: true }).catch(() =>
        gunluk(`macSonuc gönderilemedi (${susturulanId})`),
      );
      return;
    }
    yonetici.cerceveAl(c);
  });
  // Savunma katmanı (v4 §28.4): kayıt modu açıldığında ya da modRev arttığında açık bildirimler main'de de kapatılır.
  const birakModGecisi = vekili.modGecisiDinle(() => yonetici.hepsiniKapat());
  let denendi = false;
  const birakDurum = vekili.durumDinle((d) => {
    if (d.durum !== 'bagli') {
      // Bağlantı koptu: kapanış iletisi (kayıt modu geçişi) alınamayabilir; açık bildirimler hemen kapanır.
      yonetici.hepsiniKapat();
      return;
    }
    vekili.cagir('bildirim.abone', {}).then(
      () => {
        gunluk('bildirim kanalına abone olundu');
        yonetici.baglandi();
        if (denemeGoster && !denendi) {
          denendi = true;
          yonetici.cerceveAl({
            tur: 'bildirim.mac',
            yuk: { outboxId: `deneme-${Date.now()}`, tur: 'deneme', eylemler: ['aldim', 'ertele'] },
          });
        }
      },
      (hata: unknown) => gunluk(`bildirim.abone başarısız: ${hata instanceof Error ? hata.message : 'bilinmiyor'}`),
    );
  });
  return () => {
    birakDurum();
    birakModGecisi();
    birakCerceve();
    yonetici.hepsiniKapat();
  };
}

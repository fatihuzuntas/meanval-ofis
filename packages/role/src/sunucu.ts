// Röle kurulumu: node:http + ws (noServer, yalnız /v1/ws), role.db + ayrı soru.db, zamanlayıcılar.
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { WebSocketServer } from 'ws';
import { EN_BUYUK_CERCEVE, MAC_KIMLIGI, WS_KAPANIS, WS_YOLU } from '@ofis/mobil-protokol';
import type { RoleAyari } from './ayar.js';
import { CihazDeposu } from './cihaz/depo.js';
import { EslemeServisi } from './cihaz/esleme.js';
import { roleDbAc } from './db.js';
import { ImzaDogrulayici } from './http/imza.js';
import { kokenIzinliMi, Yonlendirici } from './http/yonlendirici.js';
import { KuyrukDeposu } from './kuyruk/depo.js';
import { TeslimServisi } from './kuyruk/teslim.js';
import { logcuOlustur, stdoutYazici, type LogYazici } from './log.js';
import { PushDeposu } from './push/depo.js';
import { PushGonderici, yerelFetch, type FetchFn } from './push/gonderici.js';
import { PUSH_TIK_MS, PushZamanlayici } from './push/zamanlayici.js';
import { anthropicIstemcisi } from './soru/anthropic.js';
import { geminiIstemcisi, type GeminiFetch } from './soru/gemini.js';
import type { SoruIstemcisi } from './soru/istemci.js';
import { SoruButcesi } from './soru/butce.js';
import { MacSoruYolu } from './soru/macYolu.js';
import { SoruServisi } from './soru/servis.js';
import { WsYonetici } from './ws/yonetici.js';

export type RoleKurulumu = {
  ayar: RoleAyari;
  saat?: () => number;
  fetchFn?: FetchFn;
  /** Sağlayıcı adaptörü yerine (testler); soru yine yalnız seçilen sağlayıcının anahtarı varken açıktır. */
  soruIstemcisi?: SoruIstemcisi;
  /** Gemini adaptörünün fetch'i (testler). */
  geminiFetch?: GeminiFetch;
  logYaz?: LogYazici;
  /** false: periyodik zamanlayıcılar kurulmaz (testler `tikler`i elle çağırır). */
  zamanlayicilar?: boolean;
  /** Mac-önce soru süreleri (testler kısaltır). */
  soruMacSureleri?: { kabulMs: number; yanitMs: number };
};

export type Role = {
  dinle(): Promise<{ port: number }>;
  kapat(): Promise<void>;
  /** Elle tetiklenebilir periyodik işler. */
  tikler: { kisa(): void; bakim(): void; push(): Promise<void> };
};

const KISA_TIK_MS = 5_000;

/** Yükseltme hedefinin yolu; ayrıştırılamazsa null (ör. `//`). */
export function yukseltmeYolu(url: string | undefined): string | null {
  try {
    return new URL(url ?? '/', 'http://yerel').pathname;
  } catch {
    return null;
  }
}
const BAKIM_TIK_MS = 60_000;

/** Soru yalnız seçilen sağlayıcının anahtarı varken açıktır; enjekte istemci yalnız adaptörün yerine geçer. */
export function soruIstemcisiKur(
  ayar: Pick<RoleAyari, 'soruSaglayici' | 'anthropicAnahtari' | 'geminiAnahtari'>,
  k: Pick<RoleKurulumu, 'soruIstemcisi' | 'geminiFetch'> = {},
): SoruIstemcisi | null {
  if (ayar.soruSaglayici === 'gemini') {
    const anahtar = ayar.geminiAnahtari;
    if (anahtar === null) return null;
    return k.soruIstemcisi ?? geminiIstemcisi(anahtar, k.geminiFetch);
  }
  if (ayar.soruSaglayici === 'anthropic') {
    const anahtar = ayar.anthropicAnahtari;
    if (anahtar === null) return null;
    return k.soruIstemcisi ?? anthropicIstemcisi(anahtar);
  }
  return null;
}

export function roleKur(k: RoleKurulumu): Role {
  const { ayar } = k;
  const saat = k.saat ?? Date.now;
  const log = logcuOlustur(k.logYaz ?? stdoutYazici, saat);
  const db = roleDbAc(ayar.veriDizini);
  const cihazlar = new CihazDeposu(db);
  const kuyruk = new KuyrukDeposu(db, ayar.kuyrukEnCok);
  const pushDepo = new PushDeposu(db);
  const esleme = new EslemeServisi(db, cihazlar);
  const teslim = new TeslimServisi(kuyruk, cihazlar, { macAnahtari: ayar.macAnahtari, zarfEnBuyuk: ayar.zarfEnBuyuk }, log);
  const imza = new ImzaDogrulayici(db, cihazlar);
  const gonderici = ayar.vapid === null ? null : new PushGonderici(ayar.vapid, k.fetchFn ?? yerelFetch);
  let ws: WsYonetici | null = null;
  const push = new PushZamanlayici({
    depo: pushDepo,
    cihazlar,
    gonderici,
    macaIlet: (c) => ws?.gonder(MAC_KIMLIGI, c),
    log,
  });
  ws = new WsYonetici({ db, macAnahtari: ayar.macAnahtari, cihazlar, esleme, kuyruk, teslim, push, saat, log });
  const wsy = ws;
  teslim.ileticiBagla(wsy);
  // İptal edilen cihaz: bekleyen zarf ve push öğeleri silinir, açık bağlantı 4403 ile kapanır.
  cihazlar.temizleyiciEkle((id) => {
    kuyruk.cihazSil(id);
    pushDepo.cihazSil(id);
    wsy.kimlikKapat(id, WS_KAPANIS.cihazIptal);
  });
  const iptaller = cihazlar.macAnahtariDenetle(ayar.macAnahtari, saat());
  if (iptaller.length > 0) log('mac_anahtari.degisti', { boyut: iptaller.length });

  const istemci = soruIstemcisiKur(ayar, k);
  const soru = new SoruServisi(
    istemci,
    new SoruButcesi(ayar.veriDizini, {
      gunlukTavan: ayar.gunlukTokenTavani,
      saatlik: ayar.soruSaatlik,
      saatDilimi: ayar.saatDilimi,
    }),
    { model: ayar.soruModel, ciktiTavani: ayar.soruCiktiTavani, saglayici: ayar.soruSaglayici ?? 'gemini' },
  );
  const macSoru = new MacSoruYolu({ ws: wsy, butce: (s) => soru.butceDurumu(s), saat, log, ...k.soruMacSureleri });
  wsy.soruBagla(macSoru);

  const yonlendirici = new Yonlendirici({ ayar, saat, log, cihazlar, esleme, kuyruk, teslim, push: pushDepo, imza, soru, macSoru, ws: wsy });
  const sunucu: Server = createServer((req, res) => {
    void yonlendirici.isle(req, res);
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: EN_BUYUK_CERCEVE });
  sunucu.on('upgrade', (req, soket: Socket, bas) => {
    // Olay işleyicisindeki istisna süreci düşürür: ayrıştırma ve soket hataları burada yutulur.
    soket.on('error', () => soket.destroy());
    try {
      if (yukseltmeYolu(req.url) !== WS_YOLU || !kokenIzinliMi(req.headers.origin, req.headers.host, ayar)) {
        soket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      wss.handleUpgrade(req, soket, bas, (s) => wsy.baglan(s));
    } catch {
      log('ws.yukseltme_hata');
      soket.destroy();
    }
  });

  const tikler = {
    kisa: () => wsy.zamanDenetle(),
    bakim: () => {
      const simdi = saat();
      teslim.bakim(simdi);
      esleme.bakim(simdi);
      imza.bakim(simdi);
      pushDepo.bakim(simdi);
      yonlendirici.bakim(simdi);
      cihazlar.bayatBekleyenleriSil(simdi - 86_400_000);
    },
    push: () => push.tik(saat()),
  };
  const zamanlayicilar: NodeJS.Timeout[] = [];
  if (k.zamanlayicilar !== false) {
    zamanlayicilar.push(setInterval(tikler.kisa, KISA_TIK_MS).unref());
    zamanlayicilar.push(setInterval(tikler.bakim, BAKIM_TIK_MS).unref());
    zamanlayicilar.push(setInterval(() => void tikler.push().catch(() => log('push.tik_hata')), PUSH_TIK_MS).unref());
  }

  let kapandi = false;
  return {
    tikler,
    dinle: () =>
      new Promise((coz, reddet) => {
        sunucu.once('error', reddet);
        sunucu.listen(ayar.port, ayar.adres, () => {
          sunucu.off('error', reddet);
          tikler.bakim();
          const port = (sunucu.address() as AddressInfo).port;
          log('basladi', { kod: port });
          coz({ port });
        });
      }),
    kapat: async () => {
      if (kapandi) return;
      kapandi = true;
      for (const z of zamanlayicilar) clearInterval(z);
      macSoru.kapat();
      wsy.kapat();
      wss.close();
      await new Promise<void>((coz) => {
        sunucu.close(() => coz());
        sunucu.closeAllConnections();
      });
      soru.kapat();
      db.kapat();
      log('kapandi');
    },
  };
}

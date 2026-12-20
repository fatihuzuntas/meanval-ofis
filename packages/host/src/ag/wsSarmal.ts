// Host'un tek WebSocket sarmalayıcısı (mobil-uygulama §7): yalnız yapılandırılmış röle köküne,
// https → wss; http yalnız loopback → ws. Yol sabit `/v1/ws`. Testler `fabrika` enjekte eder.
import { loopbackMi } from './loopback.js';

export const WS_ROLE_YOLU = '/v1/ws';
/** Gelen çerçeve üst sınırı (röle sınırıyla aynı). */
export const WS_EN_BUYUK_CERCEVE = 1_048_576;

export class WsSarmalHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'WsSarmalHatasi';
  }
}

export interface WsOlaylari {
  acildi(): void;
  mesaj(metin: string): void;
  kapandi(kod: number): void;
  hata(): void;
}

export interface WsBaglantisi {
  /** Açık değilse false. */
  gonder(metin: string): boolean;
  kapat(kod?: number): void;
}

/** Ağ taşıyıcısı: verilen wss/ws URL'sine bağlanır. */
export type WsFabrikasi = (url: string, olaylar: WsOlaylari) => WsBaglantisi;

/** Röle kökünü doğrular ve WS URL'sine çevirir; izinli kökten farklıysa reddeder. */
export function wsUrlHazirla(roleUrl: string, izinliKok: string): string {
  let hedef: URL;
  let izinli: URL;
  try {
    hedef = new URL(roleUrl);
    izinli = new URL(izinliKok);
  } catch {
    throw new WsSarmalHatasi('Röle adresi geçersiz');
  }
  if (hedef.username !== '' || hedef.password !== '') throw new WsSarmalHatasi('Röle adresinde kimlik bilgisi olamaz');
  if (hedef.origin !== izinli.origin) throw new WsSarmalHatasi('Röle adresi izinli kök değil');
  if (hedef.protocol === 'https:') return `wss://${hedef.host}${WS_ROLE_YOLU}`;
  if (hedef.protocol === 'http:' && loopbackMi(hedef.hostname)) return `ws://${hedef.host}${WS_ROLE_YOLU}`;
  throw new WsSarmalHatasi('Röle yalnız https (geliştirmede loopback http) olabilir');
}

type YerelWs = {
  readyState: number;
  send(veri: string): void;
  close(kod?: number): void;
  addEventListener(tur: string, fn: (olay: unknown) => void): void;
};
type YerelWsYapici = new (url: string) => YerelWs;

function yerelYapici(): YerelWsYapici {
  const yapici = (globalThis as { WebSocket?: YerelWsYapici }).WebSocket;
  if (yapici === undefined) throw new WsSarmalHatasi('WebSocket bu çalışma ortamında yok');
  return yapici;
}

/** Node 24 yerleşik WebSocket ile varsayılan taşıyıcı. */
export const yerelWsFabrikasi: WsFabrikasi = (url, olaylar) => {
  const ws = new (yerelYapici())(url);
  let kapandi = false;
  ws.addEventListener('open', () => olaylar.acildi());
  ws.addEventListener('message', (olay) => {
    const veri = (olay as { data?: unknown }).data;
    if (typeof veri !== 'string' || veri.length > WS_EN_BUYUK_CERCEVE) {
      ws.close(4400);
      return;
    }
    olaylar.mesaj(veri);
  });
  ws.addEventListener('error', () => olaylar.hata());
  ws.addEventListener('close', (olay) => {
    if (kapandi) return;
    kapandi = true;
    const kod = (olay as { code?: unknown }).code;
    olaylar.kapandi(typeof kod === 'number' ? kod : 1006);
  });
  return {
    gonder(metin) {
      if (ws.readyState !== 1) return false;
      try {
        ws.send(metin);
        return true;
      } catch {
        return false;
      }
    },
    kapat(kod = 1000) {
      try {
        ws.close(kod);
      } catch {
        // zaten kapalı
      }
    },
  };
};

export interface WsAcSecenekleri {
  /** `mobil.roleUrl`: tek izinli kök. */
  izinliKok: string;
  olaylar: WsOlaylari;
  fabrika?: WsFabrikasi;
}

/** Röleye giden WS bağlantısı açar; URL doğrulanmadan ağ çağrısı yapılmaz. */
export function wsAc(roleUrl: string, s: WsAcSecenekleri): WsBaglantisi {
  const url = wsUrlHazirla(roleUrl, s.izinliKok);
  return (s.fabrika ?? yerelWsFabrikasi)(url, s.olaylar);
}

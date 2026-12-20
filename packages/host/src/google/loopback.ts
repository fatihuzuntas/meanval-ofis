// OAuth dönüşü için tek seferlik loopback dinleyicisi (v4 §27.3: "TCP yok" kuralının dar istisnası).
// Yalnız 127.0.0.1'de, yalnız onay akışında açılır; ilk dönüş isteğini alınca ya da süre dolunca kapanır.
// Ham http modülü yasak (lint): istek satırı `node:net` üstünde elle ayrıştırılır. Kod/state loglanmaz.
import { createServer, type Server, type Socket } from 'node:net';

export const LOOPBACK_SURE_MS = 120_000;
const BASLIK_SINIRI = 8192;
const YOL = '/oauth2/donus';

export interface LoopbackDonusu {
  kod: string;
  durum: string;
}

export class LoopbackHatasi extends Error {
  constructor(readonly kod: 'zaman_asimi' | 'reddedildi' | 'gecersiz_donus' | 'kapatildi') {
    super(`OAuth dönüşü alınamadı: ${kod}`);
    this.name = 'LoopbackHatasi';
  }
}

export interface LoopbackDinleyici {
  readonly redirectUri: string;
  readonly sonaErme: number;
  /** İlk geçerli dönüş; hata/süre dolumu reddeder. Her durumda dinleyici kapanır. */
  readonly donus: Promise<LoopbackDonusu>;
  acikMi(): boolean;
  kapat(): void;
}

const SAYFA = (mesaj: string) =>
  `<!doctype html><meta charset="utf-8"><title>Meanval Ofis</title><p>${mesaj}</p>`;

function yanitla(soket: Socket, durum: 200 | 400 | 404, mesaj: string): void {
  const govde = Buffer.from(SAYFA(mesaj), 'utf8');
  const metin = durum === 200 ? 'OK' : durum === 400 ? 'Bad Request' : 'Not Found';
  soket.end(Buffer.concat([
    Buffer.from(`HTTP/1.1 ${durum} ${metin}\r\nContent-Type: text/html; charset=utf-8\r\n` +
      `Content-Length: ${govde.length}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n`, 'latin1'),
    govde,
  ]));
}

/** Tek dönüş isteğini bekleyen dinleyiciyi açar. `simdi` yalnız sonaErme alanı içindir. */
export async function loopbackDinle(sureMs = LOOPBACK_SURE_MS, simdi: () => number = Date.now): Promise<LoopbackDinleyici> {
  const sunucu: Server = createServer();
  const soketler = new Set<Socket>();
  let acik = true;
  let coz!: (d: LoopbackDonusu) => void;
  let reddet!: (h: LoopbackHatasi) => void;
  const donus = new Promise<LoopbackDonusu>((c, r) => { coz = c; reddet = r; });
  donus.catch(() => undefined);

  function kapat(hata?: LoopbackHatasi): void {
    if (!acik) return;
    acik = false;
    clearTimeout(zamanlayici);
    sunucu.close();
    for (const s of soketler) s.destroy();
    if (hata !== undefined) reddet(hata);
  }

  sunucu.on('connection', (soket) => {
    soketler.add(soket);
    soket.on('close', () => soketler.delete(soket));
    soket.on('error', () => undefined);
    soket.setTimeout(10_000, () => soket.destroy());
    let tampon = Buffer.alloc(0);
    soket.on('data', (parca: Buffer) => {
      if (!acik) { soket.destroy(); return; }
      tampon = Buffer.concat([tampon, parca]);
      const son = tampon.indexOf('\r\n\r\n');
      if (son === -1) {
        if (tampon.length > BASLIK_SINIRI) soket.destroy();
        return;
      }
      const ilkSatir = tampon.subarray(0, tampon.indexOf('\r\n')).toString('latin1');
      const [yontem, hedef] = ilkSatir.split(' ');
      let url: URL;
      try {
        url = new URL(hedef ?? '', 'http://127.0.0.1');
      } catch {
        yanitla(soket, 400, 'Geçersiz istek.');
        return;
      }
      // Tarayıcının favicon vb. ek istekleri dönüş sayılmaz.
      if (yontem !== 'GET' || url.pathname !== YOL) {
        yanitla(soket, 404, 'Bulunamadı.');
        return;
      }
      const kod = url.searchParams.get('code');
      const durum = url.searchParams.get('state');
      if (url.searchParams.get('error') !== null) {
        yanitla(soket, 200, 'Google bağlantısı iptal edildi. Bu sekmeyi kapatabilirsiniz.');
        kapat(new LoopbackHatasi('reddedildi'));
        return;
      }
      if (kod === null || durum === null || kod.length > 2048 || durum.length > 512) {
        yanitla(soket, 400, 'Geçersiz dönüş.');
        kapat(new LoopbackHatasi('gecersiz_donus'));
        return;
      }
      yanitla(soket, 200, 'Google bağlantısı alındı. Bu sekmeyi kapatıp Meanval Ofis’e dönebilirsiniz.');
      coz({ kod, durum });
      kapat();
    });
  });

  await new Promise<void>((c, r) => {
    sunucu.once('error', r);
    sunucu.listen(0, '127.0.0.1', () => { sunucu.off('error', r); c(); });
  });
  const adres = sunucu.address();
  if (adres === null || typeof adres === 'string') {
    sunucu.close();
    throw new Error('Loopback adresi alınamadı');
  }
  const zamanlayici = setTimeout(() => kapat(new LoopbackHatasi('zaman_asimi')), sureMs);
  zamanlayici.unref();
  return {
    redirectUri: `http://127.0.0.1:${adres.port}${YOL}`,
    sonaErme: simdi() + sureMs,
    donus,
    acikMi: () => acik,
    kapat: () => kapat(new LoopbackHatasi('kapatildi')),
  };
}

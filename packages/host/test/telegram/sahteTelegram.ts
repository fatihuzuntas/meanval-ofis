// Yerel sahte Telegram Bot API HTTP sunucusu (127.0.0.1, rastgele port).
// Gelen istekleri gövdeleriyle kaydeder, kuyruktan update döndürür, 429 veya hata üretebilir.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TelegramGuncelleme } from '../../src/telegram/istemci.js';

export interface SahteIstek {
  yontem: string;
  yol: string;
  botYontemi: string;
  basliklar: Record<string, string | string[] | undefined>;
  hamGovde: string;
  govde: Record<string, unknown>;
  zamanMs: number;
}

export interface HizSiniriEnjeksiyonu {
  yontem?: string;
  retryAfterSn: number;
  /** true ise retry_after yalnız HTTP Retry-After başlığında gönderilir. */
  yalnizBaslik?: boolean;
}

export interface HataEnjeksiyonu {
  yontem?: string;
  httpDurum: number;
  aciklama: string;
  errorCode?: number;
}

export interface SahteTelegramSecenekleri {
  beklenenToken?: string;
  /** Long-poll getUpdates için test tavan süresi (ms, varsayılan: 150). */
  uzunPollTavanMs?: number;
}

interface BekleyenPoll {
  uyandir: () => void;
  kapat: () => void;
}

function govdeOku(istek: IncomingMessage): Promise<string> {
  return new Promise((coz, reddet) => {
    const parcalar: Buffer[] = [];
    istek.on('data', (parca: Buffer) => parcalar.push(parca));
    istek.on('end', () => coz(Buffer.concat(parcalar).toString('utf8')));
    istek.on('error', reddet);
  });
}

function jsonYaz(yanit: ServerResponse, durum: number, veri: unknown, ekBasliklar?: Record<string, string>): void {
  const metin = JSON.stringify(veri);
  yanit.writeHead(durum, {
    'content-type': 'application/json; charset=utf-8',
    ...ekBasliklar,
  });
  yanit.end(metin);
}

export class SahteTelegramSunucusu {
  readonly #sunucu: Server;
  readonly #beklenenToken: string | undefined;
  readonly #uzunPollTavanMs: number;
  readonly istekler: SahteIstek[] = [];

  #temelUrl = '';
  #mesajSayaci = 100;
  #guncellemeKuyrugu: TelegramGuncelleme[] = [];
  #zorunluUpdateGruplari: TelegramGuncelleme[][] = [];
  #hizSinirlari: HizSiniriEnjeksiyonu[] = [];
  #hatalar: HataEnjeksiyonu[] = [];
  #bekleyenPollar = new Set<BekleyenPoll>();
  #istekDinleyiciler = new Set<(istek: SahteIstek) => void>();

  constructor(sec: SahteTelegramSecenekleri = {}) {
    this.#beklenenToken = sec.beklenenToken;
    this.#uzunPollTavanMs = sec.uzunPollTavanMs ?? 150;
    this.#sunucu = createServer((istek, yanit) => {
      void this.#istekIsle(istek, yanit);
    });
  }

  get temelUrl(): string {
    return this.#temelUrl;
  }

  async baslat(): Promise<string> {
    await new Promise<void>((coz, reddet) => {
      this.#sunucu.once('error', reddet);
      this.#sunucu.listen(0, '127.0.0.1', () => {
        this.#sunucu.off('error', reddet);
        coz();
      });
    });
    const adres = this.#sunucu.address() as AddressInfo;
    this.#temelUrl = `http://127.0.0.1:${adres.port}`;
    return this.#temelUrl;
  }

  async kapat(): Promise<void> {
    for (const p of this.#bekleyenPollar) p.kapat();
    this.#bekleyenPollar.clear();
    await new Promise<void>(coz => {
      this.#sunucu.close(() => coz());
      this.#sunucu.closeAllConnections();
    });
  }

  /** Kuyruğa yeni güncelleme ekler ve bekleyen long-poll varsa uyandırır. */
  guncellemeEkle(...guncellemeler: TelegramGuncelleme[]): void {
    this.#guncellemeKuyrugu.push(...guncellemeler);
    this.#polllariUyandir();
  }

  /**
   * Bir sonraki getUpdates çağrısının offset'e bakmadan bu listeyi döndürmesini sağlar
   * (yinelenen update_id teslimini test etmek için).
   */
  zorunluUpdateGrubuEkle(guncellemeler: TelegramGuncelleme[]): void {
    this.#zorunluUpdateGruplari.push(guncellemeler);
    this.#polllariUyandir();
  }

  hizSiniriEkle(enjeksiyon: HizSiniriEnjeksiyonu): void {
    this.#hizSinirlari.push(enjeksiyon);
  }

  hataEkle(enjeksiyon: HataEnjeksiyonu): void {
    this.#hatalar.push(enjeksiyon);
  }

  /** Koşula uyan bir istek gelene kadar bekler (mevcut istekleri de tarar). */
  istekBekle(kosul: (istek: SahteIstek) => boolean, zamanAsimiMs = 3000): Promise<SahteIstek> {
    const mevcut = this.istekler.find(kosul);
    if (mevcut) return Promise.resolve(mevcut);
    return new Promise((coz, reddet) => {
      const zamanlayici = setTimeout(() => {
        this.#istekDinleyiciler.delete(dinle);
        reddet(new Error('Beklenen sahte Telegram isteği zaman aşımına uğradı'));
      }, zamanAsimiMs);
      const dinle = (istek: SahteIstek): void => {
        if (!kosul(istek)) return;
        clearTimeout(zamanlayici);
        this.#istekDinleyiciler.delete(dinle);
        coz(istek);
      };
      this.#istekDinleyiciler.add(dinle);
    });
  }

  #polllariUyandir(): void {
    for (const p of [...this.#bekleyenPollar]) p.uyandir();
  }

  async #istekIsle(istek: IncomingMessage, yanit: ServerResponse): Promise<void> {
    const yol = istek.url ?? '/';
    const hamGovde = await govdeOku(istek);
    let govde: Record<string, unknown> = {};
    if (hamGovde.length > 0) {
      try {
        const parsed = JSON.parse(hamGovde) as unknown;
        if (typeof parsed === 'object' && parsed !== null) {
          govde = parsed as Record<string, unknown>;
        }
      } catch {
        govde = {};
      }
    }

    const eslesme = /^\/bot([^/]+)\/([A-Za-z0-9_]+)/.exec(yol);
    const gelenToken = eslesme?.[1] ?? '';
    const botYontemi = eslesme?.[2] ?? '';

    const kayit: SahteIstek = {
      yontem: istek.method ?? 'GET',
      yol,
      botYontemi,
      basliklar: istek.headers,
      hamGovde,
      govde,
      zamanMs: Date.now(),
    };
    this.istekler.push(kayit);
    for (const dinle of [...this.#istekDinleyiciler]) dinle(kayit);

    if (this.#beklenenToken !== undefined && gelenToken !== this.#beklenenToken) {
      jsonYaz(yanit, 401, { ok: false, error_code: 401, description: `Unauthorized: /bot${gelenToken}/${botYontemi}` });
      return;
    }

    const hizIndis = this.#hizSinirlari.findIndex(h => h.yontem === undefined || h.yontem === botYontemi);
    if (hizIndis !== -1) {
      const hiz = this.#hizSinirlari.splice(hizIndis, 1)[0]!;
      const basliklar = hiz.yalnizBaslik ? { 'retry-after': String(hiz.retryAfterSn) } : undefined;
      const zarf = hiz.yalnizBaslik
        ? { ok: false, error_code: 429, description: 'Too Many Requests' }
        : {
            ok: false,
            error_code: 429,
            description: `Too Many Requests: retry after ${hiz.retryAfterSn}`,
            parameters: { retry_after: hiz.retryAfterSn },
          };
      jsonYaz(yanit, 429, zarf, basliklar);
      return;
    }

    const hataIndis = this.#hatalar.findIndex(h => h.yontem === undefined || h.yontem === botYontemi);
    if (hataIndis !== -1) {
      const hata = this.#hatalar.splice(hataIndis, 1)[0]!;
      jsonYaz(yanit, hata.httpDurum, {
        ok: false,
        error_code: hata.errorCode ?? hata.httpDurum,
        description: hata.aciklama,
      });
      return;
    }

    switch (botYontemi) {
      case 'sendMessage': {
        const messageId = ++this.#mesajSayaci;
        const chatId = typeof govde.chat_id === 'number' ? govde.chat_id : Number(govde.chat_id ?? 0);
        const text = typeof govde.text === 'string' ? govde.text : '';
        jsonYaz(yanit, 200, {
          ok: true,
          result: { message_id: messageId, chat: { id: chatId, type: 'private' }, text, date: Math.floor(Date.now() / 1000) },
        });
        return;
      }
      case 'editMessageReplyMarkup':
      case 'deleteMessage':
      case 'answerCallbackQuery': {
        jsonYaz(yanit, 200, { ok: true, result: true });
        return;
      }
      case 'getUpdates': {
        await this.#getUpdatesYanitla(govde, istek, yanit);
        return;
      }
      default: {
        jsonYaz(yanit, 404, { ok: false, error_code: 404, description: `Bilinmeyen yöntem: ${botYontemi}` });
      }
    }
  }

  async #getUpdatesYanitla(
    govde: Record<string, unknown>,
    istek: IncomingMessage,
    yanit: ServerResponse,
  ): Promise<void> {
    const offset = typeof govde.offset === 'number' ? govde.offset : undefined;
    const timeoutSn = typeof govde.timeout === 'number' ? govde.timeout : 0;

    if (offset !== undefined) {
      this.#guncellemeKuyrugu = this.#guncellemeKuyrugu.filter(u => u.update_id >= offset);
    }

    const zorunlu = this.#zorunluUpdateGruplari.shift();
    if (zorunlu !== undefined) {
      jsonYaz(yanit, 200, { ok: true, result: zorunlu });
      return;
    }

    if (this.#guncellemeKuyrugu.length > 0 || timeoutSn <= 0) {
      const sonuc = this.#kuyruktanAl(offset);
      jsonYaz(yanit, 200, { ok: true, result: sonuc });
      return;
    }

    await new Promise<void>(coz => {
      let bitti = false;
      const bitir = (): void => {
        if (bitti) return;
        bitti = true;
        clearTimeout(zamanlayici);
        this.#bekleyenPollar.delete(kayit);
        istek.off('close', bitir);
        coz();
      };
      const kayit: BekleyenPoll = {
        uyandir: bitir,
        kapat: bitir,
      };
      this.#bekleyenPollar.add(kayit);
      istek.once('close', bitir);
      const bekleMs = Math.min(timeoutSn * 1000, this.#uzunPollTavanMs);
      const zamanlayici = setTimeout(bitir, bekleMs);
    });

    if (yanit.writableEnded || istek.destroyed) return;
    const zorunluSonra = this.#zorunluUpdateGruplari.shift();
    if (zorunluSonra !== undefined) {
      jsonYaz(yanit, 200, { ok: true, result: zorunluSonra });
      return;
    }
    jsonYaz(yanit, 200, { ok: true, result: this.#kuyruktanAl(offset) });
  }

  #kuyruktanAl(offset: number | undefined): TelegramGuncelleme[] {
    if (offset !== undefined) {
      this.#guncellemeKuyrugu = this.#guncellemeKuyrugu.filter(u => u.update_id >= offset);
    }
    const giden = this.#guncellemeKuyrugu.slice();
    this.#guncellemeKuyrugu = [];
    return giden;
  }
}

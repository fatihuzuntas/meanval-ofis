// Bağlantı testleri için ağsız sahte Telegram ve Coolify. FetchSarmal'a fetchFn enjekte edilir;
// URL'deki bot yöntemine göre yanıt verilir. getUpdates kuyruk boşken yeni güncelleme ya da iptal bekler.
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import type { TelegramGuncelleme, TelegramMesaj } from '../../src/telegram/istemci.js';

export const BOT_TOKEN = '123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOpp_QQ';
export const BOT_ADI = 'ofis_test_bot';
export const COOLIFY_URL = 'https://coolify.ornek.test';

export interface TelegramIstekKaydi {
  yontem: string;
  token: string;
  govde: Record<string, unknown>;
}

type Yanit = { durum: number; govde: unknown } | 'ag_hatasi';

function jsonYanit(durum: number, govde: unknown): Response {
  return new Response(JSON.stringify(govde), { status: durum, headers: { 'content-type': 'application/json' } });
}

function urlMetni(girdi: string | URL | Request): string {
  return typeof girdi === 'string' ? girdi : girdi instanceof URL ? girdi.href : girdi.url;
}

export class SahteTelegramAg {
  readonly istekler: TelegramIstekKaydi[] = [];
  getMe: Yanit = { durum: 200, govde: { ok: true, result: { id: 123456789, is_bot: true, username: BOT_ADI } } };
  /** Verilirse getUpdates bu HTTP durumuyla hata döner (örn. 409). */
  getUpdatesHata: number | null = null;
  readonly ag: FetchSarmal;
  readonly #kuyruk: TelegramGuncelleme[] = [];
  readonly #bekleyenler = new Set<() => void>();
  #sonrakiId = 1000;

  constructor() {
    this.ag = new FetchSarmal({ fetchFn: (girdi, init) => this.#isle(urlMetni(girdi), init) });
  }

  get getUpdatesSayisi(): number {
    return this.istekler.filter((i) => i.yontem === 'getUpdates').length;
  }

  gonderilenler(): TelegramIstekKaydi[] {
    return this.istekler.filter((i) => i.yontem === 'sendMessage');
  }

  mesajEkle(mesaj: Partial<TelegramMesaj> & Record<string, unknown>): number {
    const id = this.#sonrakiId++;
    this.#kuyruk.push({ update_id: id, message: { message_id: id, ...mesaj } as TelegramMesaj });
    for (const uyandir of this.#bekleyenler) uyandir();
    return id;
  }

  async #isle(url: string, init: RequestInit | undefined): Promise<Response> {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/([A-Za-z]+)$/.exec(url);
    if (!m?.[1] || !m[2]) return jsonYanit(404, { ok: false, error_code: 404 });
    const govde = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    this.istekler.push({ yontem: m[2], token: m[1], govde });
    if (m[1] !== BOT_TOKEN) return jsonYanit(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    switch (m[2]) {
      case 'getMe':
        if (this.getMe === 'ag_hatasi') throw new TypeError('fetch failed');
        return jsonYanit(this.getMe.durum, this.getMe.govde);
      case 'sendMessage':
        return jsonYanit(200, { ok: true, result: { message_id: 1, chat: { id: govde.chat_id } } });
      case 'getUpdates':
        return this.#guncellemeler(govde, init?.signal ?? undefined);
      case 'deleteMessage':
        return jsonYanit(200, { ok: true, result: true });
      default:
        return jsonYanit(404, { ok: false, error_code: 404 });
    }
  }

  async #guncellemeler(govde: Record<string, unknown>, sinyal: AbortSignal | undefined): Promise<Response> {
    if (this.getUpdatesHata !== null) {
      return jsonYanit(this.getUpdatesHata, { ok: false, error_code: this.getUpdatesHata, description: 'Conflict' });
    }
    const offset = typeof govde.offset === 'number' ? govde.offset : 0;
    const uygun = (): TelegramGuncelleme[] => this.#kuyruk.filter((g) => g.update_id >= offset);
    while (uygun().length === 0) {
      await new Promise<void>((coz, reddet) => {
        if (sinyal?.aborted) return reddet(sinyal.reason as Error);
        const uyandir = (): void => {
          this.#bekleyenler.delete(uyandir);
          sinyal?.removeEventListener('abort', iptal);
          coz();
        };
        const iptal = (): void => {
          this.#bekleyenler.delete(uyandir);
          reddet(sinyal?.reason as Error);
        };
        this.#bekleyenler.add(uyandir);
        sinyal?.addEventListener('abort', iptal, { once: true });
      });
    }
    return jsonYanit(200, { ok: true, result: uygun() });
  }
}

export interface SahteCoolify {
  ag: FetchSarmal;
  istekler: Array<{ yontem: string; yol: string; yetki: string | null }>;
}

/** Yalnız /api/v1/version'a yanıt veren sahte Coolify paneli. */
export function sahteCoolify(sec: { panelId: string; token: string; durum?: number; surum?: string; agHatasi?: boolean }): SahteCoolify {
  const istekler: SahteCoolify['istekler'] = [];
  const ag = new FetchSarmal({
    varsayilanTelegram: false,
    coolifyPanelleri: [{ id: sec.panelId, url: COOLIFY_URL }],
    fetchFn: async (girdi, init) => {
      const url = new URL(urlMetni(girdi));
      const yetki = new Headers(init?.headers).get('authorization');
      istekler.push({ yontem: init?.method ?? 'GET', yol: url.pathname, yetki });
      if (sec.agHatasi === true) throw new TypeError('fetch failed');
      if (yetki !== `Bearer ${sec.token}`) return new Response('Unauthenticated', { status: 401 });
      if (url.pathname !== '/api/v1/version') return new Response('yok', { status: 404 });
      return new Response(sec.surum ?? '4.0.0-beta.441', { status: sec.durum ?? 200 });
    },
  });
  return { ag, istekler };
}

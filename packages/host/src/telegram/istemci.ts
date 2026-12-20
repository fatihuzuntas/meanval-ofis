// Telegram Bot API istemcisi (plan §21.3, §27.0, §27.1).
// Tüm ağ çağrıları FetchSarmal üzerinden geçer; 429 retry_after desteklenir; token redakte edilir.
import { agMetniGizle, TELEGRAM_HEDEF_ID, type FetchSarmal } from '../ag/fetchSarmal.js';
import { opakJetonBicimiGecerliMi } from './jeton.js';

/** getUpdates dışındaki çağrılar ve timeout=0 boşaltma için sabit üst süre payı. */
export const SABIT_ZAMAN_ASIMI_MS = 20_000;
/** getUpdates long-poll süresine eklenen ağ payı (sn). */
export const POLL_AG_PAYI_SN = 15;
/** retry_after bundan büyükse beklenmez; hata fırlatılıp yeniden planlama çağırana bırakılır. */
export const EN_COK_RETRY_AFTER_SN = 30;

export type TelegramAllowedUpdate = 'callback_query' | 'message';

export type HatirlatmaDilimi = 'sabah' | 'ogle' | 'aksam' | 'gece' | 'ek1' | 'ek2' | 'ek3' | 'ek4';

const DILIM_ETIKETLERI: Record<HatirlatmaDilimi, string> = {
  sabah: 'Sabah',
  ogle: 'Öğle',
  aksam: 'Akşam',
  gece: 'Gece',
  ek1: 'Ek 1',
  ek2: 'Ek 2',
  ek3: 'Ek 3',
  ek4: 'Ek 4',
};

export interface TelegramInlineKeyboardDugme {
  text: string;
  callback_data: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardDugme[][];
}

export interface TelegramKullanici {
  id: number;
  is_bot?: boolean;
  first_name?: string;
}

export interface TelegramSohbet {
  id: number;
  type?: string;
}

export interface TelegramMesaj {
  message_id: number;
  chat: TelegramSohbet;
  from?: TelegramKullanici;
  date?: number;
  text?: string;
  /** Aracılı mesaj işaretleri (yalnız varlığına bakılır; M13 komutları reddeder). */
  forward_origin?: unknown;
  forward_from?: unknown;
  forward_from_chat?: unknown;
  forward_date?: unknown;
  via_bot?: unknown;
  sender_chat?: unknown;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramKullanici;
  message?: TelegramMesaj;
  data?: string;
}

export interface TelegramGuncelleme {
  update_id: number;
  callback_query?: TelegramCallbackQuery;
  message?: TelegramMesaj;
}

export interface SendMessageIstek {
  chatId: number | string;
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  disableNotification?: boolean;
  sinyal?: AbortSignal;
}

export interface EditMessageReplyMarkupIstek {
  chatId: number | string;
  messageId: number;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  sinyal?: AbortSignal;
}

export interface AnswerCallbackQueryIstek {
  callbackQueryId: string;
  text?: string;
  showAlert?: boolean;
  sinyal?: AbortSignal;
}

export interface DeleteMessageIstek {
  chatId: number | string;
  messageId: number;
  sinyal?: AbortSignal;
}

export interface GetUpdatesIstek {
  offset?: number;
  timeout?: number;
  limit?: number;
  allowedUpdates?: readonly TelegramAllowedUpdate[];
  sinyal?: AbortSignal;
}

export type BekleFn = (ms: number, sinyal?: AbortSignal) => Promise<void>;

export interface TelegramIstemciSecenekleri {
  fetchSarmal: FetchSarmal;
  botToken: string;
  /** Kayıtlı hedef kimliği (varsayılan: 'telegram'). */
  hedefId?: string;
  /** 429 yanıtında kaç kez retry_after bekleyip yeniden denensin (varsayılan: 3). */
  enFazla429Deneme?: number;
  /** Testlerde sahte bekleme enjekte etmek için. */
  bekleFn?: BekleFn;
  /** 429'da beklenecek en büyük retry_after (sn); aşılırsa TelegramHizSiniriHatasi hemen fırlar. */
  enCokRetryAfterSn?: number;
  /** getUpdates dışı çağrıların zaman aşımı (ms, varsayılan 20 sn). */
  sabitZamanAsimiMs?: number;
  /** 429 gözlemi (test/log). */
  onHizSiniri?: (retryAfterSn: number, yontem: string) => void;
}

export class TelegramApiHatasi extends Error {
  constructor(
    readonly yontem: string,
    readonly httpDurum: number,
    readonly errorCode: number | undefined,
    mesaj: string,
  ) {
    super(mesaj);
    this.name = 'TelegramApiHatasi';
  }
}

export class TelegramHizSiniriHatasi extends TelegramApiHatasi {
  constructor(
    yontem: string,
    readonly retryAfterSn: number,
    mesaj: string,
  ) {
    super(yontem, 429, 429, mesaj);
    this.name = 'TelegramHizSiniriHatasi';
  }
}

interface TelegramZarf {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

/**
 * Sağlık sınıfı kuralına (plan §27.1, §28.4) uygun nötr hatırlatma mesajı ve düğme yapısı üretir.
 * Yalnız kapalı dilim etiketi, sabit düğme adları ve opak jetonlar yer alır.
 */
export function hatirlatmaMesajiOlustur(girdi: {
  dilim: HatirlatmaDilimi;
  kayitModu?: boolean;
  aldimJetonu: string;
  erteleJetonu: string;
}): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  if (!Object.hasOwn(DILIM_ETIKETLERI, girdi.dilim)) {
    throw new RangeError('Geçersiz hatırlatma dilimi');
  }
  if (!opakJetonBicimiGecerliMi(girdi.aldimJetonu) || !opakJetonBicimiGecerliMi(girdi.erteleJetonu)) {
    throw new RangeError('Düğme verisi opak jeton biçiminde olmalıdır');
  }
  const text = girdi.kayitModu === true ? 'Hatırlatma' : `Hatırlatma · ${DILIM_ETIKETLERI[girdi.dilim]}`;
  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Aldım', callback_data: girdi.aldimJetonu },
          { text: 'Ertele', callback_data: girdi.erteleJetonu },
        ],
      ],
    },
  };
}

export function varsayilanBekle(ms: number, sinyal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (sinyal?.aborted) return Promise.reject(sinyal.reason ?? new DOMException('İptal edildi', 'AbortError'));
  return new Promise((coz, reddet) => {
    const iptal = (): void => {
      clearTimeout(zamanlayici);
      reddet(sinyal?.reason ?? new DOMException('İptal edildi', 'AbortError'));
    };
    const zamanlayici = setTimeout(() => {
      sinyal?.removeEventListener('abort', iptal);
      coz();
    }, ms);
    sinyal?.addEventListener('abort', iptal, { once: true });
  });
}

function zarfCoz(veri: unknown): TelegramZarf | undefined {
  if (typeof veri !== 'object' || veri === null || !('ok' in veri)) return undefined;
  const aday = veri as Record<string, unknown>;
  if (typeof aday.ok !== 'boolean') return undefined;
  const zarf: TelegramZarf = { ok: aday.ok };
  if ('result' in aday) zarf.result = aday.result;
  if (typeof aday.error_code === 'number') zarf.error_code = aday.error_code;
  if (typeof aday.description === 'string') zarf.description = aday.description;
  if (typeof aday.parameters === 'object' && aday.parameters !== null) {
    const p = aday.parameters as Record<string, unknown>;
    if (typeof p.retry_after === 'number') zarf.parameters = { retry_after: p.retry_after };
  }
  return zarf;
}

function retryAfterBul(zarf: TelegramZarf | undefined, yanit: Response): number {
  const zarftan = zarf?.parameters?.retry_after;
  if (typeof zarftan === 'number' && Number.isFinite(zarftan) && zarftan > 0) return zarftan;
  const baslik = yanit.headers.get('retry-after');
  if (baslik !== null) {
    const sayi = Number(baslik);
    if (Number.isFinite(sayi) && sayi > 0) return sayi;
  }
  return 1;
}

export class TelegramIstemci {
  readonly #fetchSarmal: FetchSarmal;
  readonly #botToken: string;
  readonly #hedefId: string;
  readonly #enFazla429Deneme: number;
  readonly #bekleFn: BekleFn;
  readonly #enCokRetryAfterSn: number;
  readonly #sabitZamanAsimiMs: number;
  readonly #onHizSiniri: ((retryAfterSn: number, yontem: string) => void) | undefined;

  constructor(sec: TelegramIstemciSecenekleri) {
    if (sec.botToken.trim().length === 0) {
      throw new Error('Telegram bot token boş olamaz');
    }
    this.#fetchSarmal = sec.fetchSarmal;
    this.#botToken = sec.botToken;
    this.#hedefId = sec.hedefId ?? TELEGRAM_HEDEF_ID;
    this.#enFazla429Deneme = sec.enFazla429Deneme ?? 3;
    this.#bekleFn = sec.bekleFn ?? varsayilanBekle;
    this.#enCokRetryAfterSn = sec.enCokRetryAfterSn ?? EN_COK_RETRY_AFTER_SN;
    this.#sabitZamanAsimiMs = sec.sabitZamanAsimiMs ?? SABIT_ZAMAN_ASIMI_MS;
    this.#onHizSiniri = sec.onHizSiniri;
  }

  async sendMessage(istek: SendMessageIstek): Promise<TelegramMesaj> {
    const govde: Record<string, unknown> = {
      chat_id: istek.chatId,
      text: istek.text,
      ...(istek.replyMarkup !== undefined ? { reply_markup: istek.replyMarkup } : {}),
      ...(istek.disableNotification !== undefined ? { disable_notification: istek.disableNotification } : {}),
    };
    const sonuc = await this.#cagir('sendMessage', govde, istek.sinyal);
    return sonuc as TelegramMesaj;
  }

  async editMessageReplyMarkup(istek: EditMessageReplyMarkupIstek): Promise<TelegramMesaj | boolean> {
    const govde: Record<string, unknown> = {
      chat_id: istek.chatId,
      message_id: istek.messageId,
      reply_markup: istek.replyMarkup ?? { inline_keyboard: [] },
    };
    const sonuc = await this.#cagir('editMessageReplyMarkup', govde, istek.sinyal);
    return sonuc as TelegramMesaj | boolean;
  }

  async answerCallbackQuery(istek: AnswerCallbackQueryIstek): Promise<boolean> {
    const govde: Record<string, unknown> = {
      callback_query_id: istek.callbackQueryId,
      ...(istek.text !== undefined ? { text: istek.text } : {}),
      ...(istek.showAlert !== undefined ? { show_alert: istek.showAlert } : {}),
    };
    const sonuc = await this.#cagir('answerCallbackQuery', govde, istek.sinyal);
    return Boolean(sonuc);
  }

  /** PIN gibi hassas mesajı sohbetten siler (Bot API: son 48 saat). */
  async deleteMessage(istek: DeleteMessageIstek): Promise<boolean> {
    const sonuc = await this.#cagir('deleteMessage', { chat_id: istek.chatId, message_id: istek.messageId }, istek.sinyal);
    return Boolean(sonuc);
  }

  async getUpdates(istek: GetUpdatesIstek = {}): Promise<TelegramGuncelleme[]> {
    const govde: Record<string, unknown> = {
      ...(istek.offset !== undefined ? { offset: istek.offset } : {}),
      ...(istek.timeout !== undefined ? { timeout: istek.timeout } : {}),
      ...(istek.limit !== undefined ? { limit: istek.limit } : {}),
      ...(istek.allowedUpdates !== undefined ? { allowed_updates: [...istek.allowedUpdates] } : {}),
    };
    const zamanAsimiMs = ((istek.timeout ?? 0) + POLL_AG_PAYI_SN) * 1000;
    const sonuc = await this.#cagir('getUpdates', govde, istek.sinyal, zamanAsimiMs);
    return Array.isArray(sonuc) ? (sonuc as TelegramGuncelleme[]) : [];
  }

  async #cagir(
    yontem: string,
    govde: Record<string, unknown>,
    sinyal?: AbortSignal,
    zamanAsimiMs: number = this.#sabitZamanAsimiMs,
  ): Promise<unknown> {
    const temel = this.#fetchSarmal.hedefTemelUrl(this.#hedefId);
    const url = `${temel}/bot${this.#botToken}/${yontem}`;

    for (let deneme = 0; ; deneme++) {
      const yanit = await this.#fetchSarmal.cagir(url, {
        yontem: 'POST',
        basliklar: { 'content-type': 'application/json' },
        govde: JSON.stringify(govde),
        sirHedefi: this.#hedefId,
        urlSirlari: [this.#botToken],
        zamanAsimiMs,
        ...(sinyal !== undefined ? { sinyal } : {}),
      });

      const hamMetin = await yanit.text();
      let zarf: TelegramZarf | undefined;
      try {
        zarf = zarfCoz(JSON.parse(hamMetin) as unknown);
      } catch {
        zarf = undefined;
      }

      if (yanit.status === 429 || zarf?.error_code === 429) {
        const retryAfterSn = retryAfterBul(zarf, yanit);
        this.#onHizSiniri?.(retryAfterSn, yontem);
        if (deneme < this.#enFazla429Deneme && retryAfterSn <= this.#enCokRetryAfterSn) {
          await this.#bekleFn(retryAfterSn * 1000, sinyal);
          continue;
        }
        const mesaj = this.#gizle(`Telegram 429 (${yontem}): retry_after=${retryAfterSn}s`);
        throw new TelegramHizSiniriHatasi(yontem, retryAfterSn, mesaj);
      }

      if (!yanit.ok || !zarf || !zarf.ok) {
        const aciklama = zarf?.description ?? hamMetin.slice(0, 200);
        const mesaj = this.#gizle(`Telegram API hatası (${yontem}, HTTP ${yanit.status}): ${aciklama}`);
        throw new TelegramApiHatasi(yontem, yanit.status, zarf?.error_code, mesaj);
      }

      return zarf.result;
    }
  }

  #gizle(metin: string): string {
    return agMetniGizle(metin, [this.#botToken]);
  }
}

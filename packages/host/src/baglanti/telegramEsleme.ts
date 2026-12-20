// Sohbet kimliğini `/start <kod>` ile otomatik eşler. Gelen dinleyiciyle çakışmamak için önce
// dinleyici duraklatılır, sonra aynı kilit alınır (getUpdates tek tüketici). Yalnız özel sohbet ve
// chat.id === from.id mesajı kabul edilir; uymayan mesaja yanıt verilmez (bot varlığı sızmaz).
// Sohbet kimliği loglanmaz; yalnız ••son4.
import { randomBytes, randomUUID } from 'node:crypto';
import type { BaglantiEslemeBaslatSonucu, BaglantiEslemeDurumSonucu } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { TelegramDurumDeposu } from '../telegram/gelenTipler.js';
import { TelegramApiHatasi, TelegramIstemci, varsayilanBekle, type TelegramMesaj } from '../telegram/istemci.js';
import { kilitAl, TelegramDinleyiciKilitHatasi, type AlinanKilit } from '../telegram/kilit.js';
import { girisAilesiMi } from '../telegram/yetkili.js';

export interface TelegramEslemeSecenekleri {
  ag: FetchSarmal;
  veriDizini: string;
  durumDeposu: (botKimligi: string) => TelegramDurumDeposu;
  sohbetYaz: (sohbetKimligi: string) => void;
  dinleyiciDuraklat?: () => Promise<() => Promise<void>>;
  eslendi?: () => void;
  saat?: () => number;
  sureMs?: number;
  pollTimeoutSn?: number;
  rastgele?: (n: number) => Buffer;
  log?: (s: string) => void;
}

type Durum = BaglantiEslemeDurumSonucu['durum'];

interface Esleme {
  id: string;
  durum: Durum;
  sohbetEtiketi: string | null;
  son: number;
  iptal: AbortController;
  zamanlayici: ReturnType<typeof setTimeout> | undefined;
  dongu: Promise<void>;
}

const KOD = /^[A-Za-z0-9_-]{12}$/;
const ARACI_ALANLAR = ['forward_origin', 'forward_from', 'forward_from_chat', 'forward_date', 'via_bot', 'sender_chat'];
const HATA_BEKLEME_MS = 2000;
const SAKLANAN_ESLEME = 5;

/** Kabul edilen mesajın sohbet kimliği; uymazsa null. */
export function eslemeMesajiKabul(m: TelegramMesaj | undefined, kod: string, baslangicSn: number): number | null {
  if (m === undefined || typeof m !== 'object' || m === null) return null;
  if (m.text !== `/start ${kod}`) return null;
  if (typeof m.chat !== 'object' || m.chat === null || m.chat.type !== 'private') return null;
  const id = m.chat.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof m.from !== 'object' || m.from === null || m.from.id !== id || m.from.is_bot === true) return null;
  if (ARACI_ALANLAR.some((a) => Object.hasOwn(m, a))) return null;
  if (typeof m.date !== 'number' || m.date < baslangicSn) return null;
  return id;
}

export function sohbetEtiketi(kimlik: string): string {
  return `••${kimlik.slice(-4)}`;
}

export class TelegramEsleme {
  readonly #s: TelegramEslemeSecenekleri;
  readonly #saat: () => number;
  readonly #eslemeler = new Map<string, Esleme>();
  #mesgul = false;
  /** `kapat()` sayacı: başlatma beklerken kapatılan eşleme kod etkinleştirmez. */
  #kapatSurum = 0;

  constructor(s: TelegramEslemeSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
  }

  async baslat(bot: { token: string; kullaniciAdi: string }): Promise<BaglantiEslemeBaslatSonucu> {
    if (this.#mesgul) throw new IpcHatasi('esleme_suruyor', 'Bir eşleme zaten sürüyor');
    this.#mesgul = true;
    const surum = this.#kapatSurum;
    let devam: (() => Promise<void>) | undefined;
    let kilit: AlinanKilit;
    try {
      devam = await this.#s.dinleyiciDuraklat?.();
    } catch {
      this.#mesgul = false;
      throw new IpcHatasi('dinleyici_mesgul', 'Telegram dinleyicisi şu an meşgul');
    }
    try {
      kilit = await kilitAl(this.#s.veriDizini);
    } catch (hata) {
      await this.#guvenli(devam);
      this.#mesgul = false;
      if (hata instanceof TelegramDinleyiciKilitHatasi) {
        throw new IpcHatasi('dinleyici_mesgul', 'Telegram dinleyicisi şu an meşgul');
      }
      throw hata;
    }
    if (surum !== this.#kapatSurum) {
      kilit.kilit.birak();
      await this.#guvenli(devam);
      this.#mesgul = false;
      throw new IpcHatasi('kayit_modu', 'Eşleme kapatıldı');
    }
    const kod = (this.#s.rastgele ?? randomBytes)(9).toString('base64url');
    if (!KOD.test(kod)) {
      kilit.kilit.birak();
      await this.#guvenli(devam);
      this.#mesgul = false;
      throw new IpcHatasi('esleme_yok', 'Eşleme kodu üretilemedi');
    }
    const simdi = this.#saat();
    const sureMs = this.#s.sureMs ?? 5 * 60_000;
    const e: Esleme = {
      id: randomUUID(), durum: 'bekliyor', sohbetEtiketi: null, son: simdi + sureMs,
      iptal: new AbortController(), zamanlayici: undefined, dongu: Promise.resolve(),
    };
    e.zamanlayici = setTimeout(() => this.#bitir(e, 'suresi_doldu'), sureMs);
    e.zamanlayici.unref?.();
    this.#sakla(e);
    e.dongu = this.#dongu(e, bot.token, kod, Math.floor(simdi / 1000)).finally(async () => {
      clearTimeout(e.zamanlayici);
      try {
        kilit.kilit.birak();
      } catch {
        this.#s.log?.('Telegram eşleme kilidi bırakılamadı');
      }
      await this.#guvenli(devam);
      this.#mesgul = false;
      try {
        if (e.durum === 'eslendi') this.#s.eslendi?.();
      } catch {
        this.#s.log?.('Telegram eşleme sonrası bildirim başarısız');
      }
    });
    return {
      eslemeId: e.id, kod, botAdi: bot.kullaniciAdi,
      derinBaglanti: `https://t.me/${bot.kullaniciAdi}?start=${kod}`, sonGecerlilik: e.son,
    };
  }

  durum(eslemeId: string): BaglantiEslemeDurumSonucu {
    const e = this.#bul(eslemeId);
    if (e.durum === 'bekliyor' && this.#saat() >= e.son) this.#bitir(e, 'suresi_doldu');
    return { durum: e.durum, sohbetEtiketi: e.sohbetEtiketi };
  }

  async iptal(eslemeId: string): Promise<void> {
    const e = this.#bul(eslemeId);
    this.#bitir(e, 'iptal');
    await e.dongu;
  }

  async kapat(): Promise<void> {
    this.#kapatSurum++;
    const donguler = [...this.#eslemeler.values()].map((e) => {
      this.#bitir(e, 'iptal');
      return e.dongu;
    });
    await Promise.all(donguler);
  }

  #bul(eslemeId: string): Esleme {
    const e = this.#eslemeler.get(eslemeId);
    if (e === undefined) throw new IpcHatasi('esleme_yok', 'Eşleme bulunamadı');
    return e;
  }

  #sakla(e: Esleme): void {
    this.#eslemeler.set(e.id, e);
    for (const eski of this.#eslemeler.keys()) {
      if (this.#eslemeler.size <= SAKLANAN_ESLEME) break;
      this.#eslemeler.delete(eski);
    }
  }

  #bitir(e: Esleme, durum: Exclude<Durum, 'bekliyor'>): void {
    if (e.durum !== 'bekliyor') return;
    e.durum = durum;
    clearTimeout(e.zamanlayici);
    e.iptal.abort();
  }

  async #guvenli(devam: (() => Promise<void>) | undefined): Promise<void> {
    try {
      await devam?.();
    } catch {
      this.#s.log?.('Telegram dinleyicisi geri açılamadı');
    }
  }

  async #dongu(e: Esleme, token: string, kod: string, baslangicSn: number): Promise<void> {
    try {
      const istemci = new TelegramIstemci({ fetchSarmal: this.#s.ag, botToken: token, enFazla429Deneme: 0 });
      const depo = this.#s.durumDeposu(token.split(':')[0] ?? '');
      let imlec = await depo.sonUpdateIdOku();
      while (e.durum === 'bekliyor') {
        if (this.#saat() >= e.son) return this.#bitir(e, 'suresi_doldu');
        let guncellemeler;
        try {
          guncellemeler = await istemci.getUpdates({
            ...(imlec !== undefined ? { offset: imlec + 1 } : {}),
            timeout: this.#s.pollTimeoutSn ?? 20, allowedUpdates: ['message'], sinyal: e.iptal.signal,
          });
        } catch (hata) {
          if (e.durum !== 'bekliyor') return;
          // 409: başka getUpdates tüketicisi; 401/404: token geçersiz. Diğerleri geçici.
          if (hata instanceof TelegramApiHatasi && hata.httpDurum !== 429 && hata.httpDurum < 500) {
            this.#s.log?.(`Telegram eşleme durdu (HTTP ${hata.httpDurum})`);
            return this.#bitir(e, 'hata');
          }
          await varsayilanBekle(HATA_BEKLEME_MS, e.iptal.signal).catch(() => undefined);
          continue;
        }
        for (const g of guncellemeler) {
          if (e.durum !== 'bekliyor') return;
          if (!Number.isSafeInteger(g.update_id)) continue;
          if (imlec === undefined || g.update_id > imlec) {
            imlec = g.update_id;
            await depo.sonUpdateIdYaz(imlec);
          }
          const sohbet = eslemeMesajiKabul(g.message, kod, baslangicSn);
          if (sohbet !== null) return await this.#eslestir(e, istemci, sohbet);
          await this.#pinSil(istemci, g.message);
        }
      }
    } catch {
      this.#s.log?.('Telegram eşleme beklenmeyen hatayla durdu');
      this.#bitir(e, 'hata');
    }
  }

  /** Eşleme sürerken yazılan `/giris` PIN taşıyabilir: tüketilen mesaj sohbette kalmaz. */
  async #pinSil(istemci: TelegramIstemci, m: TelegramMesaj | undefined): Promise<void> {
    if (m === undefined || !girisAilesiMi(m.text) || typeof m.chat?.id !== 'number') return;
    try {
      await istemci.deleteMessage({ chatId: m.chat.id, messageId: m.message_id });
    } catch {
      this.#s.log?.('Telegram eşleme: PIN mesajı silinemedi');
    }
  }

  async #eslestir(e: Esleme, istemci: TelegramIstemci, sohbet: number): Promise<void> {
    const kimlik = String(sohbet);
    try {
      this.#s.sohbetYaz(kimlik);
    } catch {
      this.#s.log?.('Telegram sohbet kimliği Keychain’e yazılamadı');
      return this.#bitir(e, 'hata');
    }
    // Döngü denetimi ile buraya kadar await yok; durum hâlâ 'bekliyor'.
    e.sohbetEtiketi = sohbetEtiketi(kimlik);
    this.#bitir(e, 'eslendi');
    this.#s.log?.(`Telegram sohbeti eşlendi (${e.sohbetEtiketi})`);
    try {
      await istemci.sendMessage({ chatId: sohbet, text: 'Ofis bu sohbete bağlandı.' });
    } catch {
      this.#s.log?.('Telegram eşleme onay mesajı gönderilemedi');
    }
  }
}

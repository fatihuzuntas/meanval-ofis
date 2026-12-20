// Telegram tek getUpdates long-poll döngüsü (plan §21.4, §27.0, §27.1).
// Allowlist (chat.id + from.id), kalıcı update_id tekilleştirme, tek kullanımlık jeton,
// uyanış boşaltması ve tek dinleyici kilidi bu modülde birleşir. M13 komutları (komut.ts) aynı döngüde.
import { agMetniGizle } from '../ag/fetchSarmal.js';
import {
  TelegramHizSiniriHatasi, varsayilanBekle, type BekleFn, type TelegramAllowedUpdate, type TelegramCallbackQuery,
  type TelegramGuncelleme,
} from './istemci.js';
import {
  gelistirmeVeriDiziniMi, type AtlamaNedeni, type BaslatSonucu, type TelegramGelenSecenekleri, type UyanisBosaltSonucu,
} from './gelenTipler.js';
import { kilitAl, kilitBirak, type AlinanKilit } from './kilit.js';

export type * from './gelenTipler.js';
export { GELISTIRME_DIZIN_ADI, gelistirmeVeriDiziniMi } from './gelenTipler.js';
export { KILIT_DOSYASI, TelegramDinleyiciKilitHatasi } from './kilit.js';

const BOSALTMA_IPTALI = Symbol('bosaltma_iptali');
/** 429'da döngünün bekleyeceği en uzun süre. */
const EN_COK_HIZ_BEKLEME_MS = 60_000;

interface GuncellemeSonucu {
  eylem: boolean;
  /** Geçici hata: imleç ilerlemedi, güncelleme yeniden denenecek. */
  tekrar: boolean;
}

export class TelegramGelenDinleyici {
  readonly #sec: TelegramGelenSecenekleri;
  readonly #allowedUpdates: readonly TelegramAllowedUpdate[];
  readonly #simdiFn: () => number;
  readonly #bekleFn: BekleFn;
  readonly #pollTimeoutSn: number;
  readonly #hataBeklemeMs: number;
  readonly #enFazlaBosaltmaTuru: number;
  readonly #enFazlaDeneme: number;
  readonly #dugmeKaldir: boolean;

  #calisiyor = false;
  #durduruldu = false;
  #kapaniyor = false;
  #kilit: AlinanKilit | undefined;
  #donguSozu: Promise<void> | undefined;
  #aktifPollIptal: AbortController | undefined;
  readonly #bosaltmaIptalleri = new Set<AbortController>();
  readonly #denemeSayaci = new Map<number, number>();
  #sonUpdateId: number | undefined;
  #durumYuklendi = false;
  #bosaltmaBekliyor = false;
  #aktifTurSozu: Promise<void> = Promise.resolve();
  #bosaltmaKuyrugu: Promise<unknown> = Promise.resolve();
  #devamCoz: (() => void) | undefined;

  constructor(sec: TelegramGelenSecenekleri) {
    this.#sec = sec;
    this.#simdiFn = sec.simdiFn ?? Date.now;
    this.#bekleFn = sec.bekleFn ?? varsayilanBekle;
    this.#pollTimeoutSn = sec.pollTimeoutSn ?? 25;
    this.#hataBeklemeMs = sec.hataBeklemeMs ?? 1000;
    this.#enFazlaBosaltmaTuru = sec.enFazlaBosaltmaTuru ?? 50;
    this.#enFazlaDeneme = Math.max(1, sec.enFazlaIslemeDenemesi ?? 3);
    this.#dugmeKaldir = sec.dugmeKaldir ?? true;
    // Tek getUpdates döngüsü: komutlar açıksa allowed_updates `message` ile genişler (v4 §27.0).
    this.#allowedUpdates = [...(this.#dugmeDinler() ? ['callback_query' as const] : []),
      ...(sec.komutIsleyici !== undefined ? ['message' as const] : [])];
  }

  /** Hatırlatma düğmeleri ya da K3 onay kartı düğmeleri açık mı. */
  #dugmeDinler(): boolean {
    return this.#sec.dugmeYaniti === true || this.#sec.ekCallback !== undefined;
  }

  get calisiyor(): boolean {
    return this.#calisiyor;
  }

  /** Hem döngü hem uyanış boşaltması için ortak ön koşul (düğme yanıtı, geliştirme kapalılığı). */
  #onKosulSorunu(): 'gelistirme_kapali' | 'dugme_yaniti_kapali' | undefined {
    // Varsayılan KAPALI: düğme yanıtı ya da gelen komutlar için açık tercih şart.
    if (!this.#dugmeDinler() && this.#sec.komutIsleyici === undefined) return 'dugme_yaniti_kapali';
    const gelistirme =
      this.#sec.gelistirmeModu ??
      (this.#sec.veriDizini !== undefined && gelistirmeVeriDiziniMi(this.#sec.veriDizini));
    if (gelistirme && this.#sec.gelistirmedeEtkinlestir !== true) return 'gelistirme_kapali';
    return undefined;
  }

  /** Tek long-poll döngüsünü başlatır. Geliştirme dizininde varsayılan kapalıdır. */
  async baslat(): Promise<BaslatSonucu> {
    if (this.#calisiyor) return { baslatildi: false, neden: 'zaten_calisiyor' };
    const neden = this.#onKosulSorunu();
    if (neden !== undefined) return { baslatildi: false, neden };

    if (this.#sec.veriDizini !== undefined) {
      this.#kilit = await kilitAl(this.#sec.veriDizini);
    }
    try {
      await this.#durumYukle();
    } catch (hata) {
      await this.#kilidiBirak();
      throw hata;
    }
    this.#durduruldu = false;
    this.#sec.komutIsleyici?.baslangicIsaretle();
    this.#calisiyor = true;
    this.#donguSozu = this.#pollDongusu();
    return { baslatildi: true };
  }

  async #kilidiBirak(): Promise<void> {
    const kilit = this.#kilit;
    this.#kilit = undefined;
    if (kilit !== undefined) await kilitBirak(kilit);
  }

  /** Döngüyü ve süren boşaltmaları iptal edip bekler, sonra tek dinleyici kilidini bırakır. */
  async durdur(): Promise<void> {
    this.#kapaniyor = true;
    try {
      this.#durduruldu = true;
      this.#aktifPollIptal?.abort();
      for (const iptal of this.#bosaltmaIptalleri) iptal.abort();
      this.#devamCoz?.();
      this.#devamCoz = undefined;
      if (this.#donguSozu) {
        await this.#donguSozu;
        this.#donguSozu = undefined;
      }
      await this.#bosaltmaKuyrugu;
      this.#calisiyor = false;
      await this.#kilidiBirak();
    } finally {
      this.#kapaniyor = false;
    }
  }

  /**
   * Uyanış/açılış boşaltması: bekleyen tüm güncellemeleri timeout=0 ile tüketir,
   * işler ve bitince çağırana döner. Kaçırıldı hesabı bundan sonra yapılır.
   * Döngüyle aynı ön koşullara (düğme yanıtı, geliştirme kapalılığı) ve tek dinleyici kilidine tabidir.
   */
  async uyanisBosalt(): Promise<UyanisBosaltSonucu> {
    const atlanan = this.#atlamaSonucu();
    if (atlanan !== undefined) return atlanan;
    const is = this.#bosaltmaKuyrugu.then(() => this.#atlamaSonucu() ?? this.#uyanisBosaltIc());
    this.#bosaltmaKuyrugu = is.catch(() => undefined);
    return is;
  }

  #atlamaSonucu(): UyanisBosaltSonucu | undefined {
    const neden: AtlamaNedeni | undefined = this.#kapaniyor ? 'kapaniyor' : this.#onKosulSorunu();
    if (neden === undefined) return undefined;
    return {
      guncellemeSayisi: 0,
      islenenEylemSayisi: 0,
      sonUpdateId: this.#sonUpdateId,
      tamamlandi: false,
      atlandi: neden,
    };
  }

  async #uyanisBosaltIc(): Promise<UyanisBosaltSonucu> {
    // Döngü çalışmıyorsa kilit bizde değildir: boşaltma da aynı tek dinleyici kilidini almalı.
    let gecici: AlinanKilit | undefined;
    if (!this.#calisiyor && this.#kilit === undefined && this.#sec.veriDizini !== undefined) {
      gecici = await kilitAl(this.#sec.veriDizini);
    }
    const iptal = new AbortController();
    this.#bosaltmaIptalleri.add(iptal);
    let bekletildi = false;
    let guncellemeSayisi = 0;
    let islenenEylemSayisi = 0;
    let tamamlandi = false;
    try {
      await this.#durumYukle();
      if (this.#calisiyor) {
        this.#bosaltmaBekliyor = true;
        bekletildi = true;
        this.#aktifPollIptal?.abort(BOSALTMA_IPTALI);
        await this.#aktifTurSozu;
      }
      tur: for (let tur = 0; tur < this.#enFazlaBosaltmaTuru; tur++) {
        if (iptal.signal.aborted) break;
        const oncekiSon = this.#sonUpdateId;
        const liste = await this.#sec.istemci.getUpdates({
          ...(this.#sonUpdateId !== undefined ? { offset: this.#sonUpdateId + 1 } : {}),
          timeout: 0,
          allowedUpdates: this.#allowedUpdates,
          sinyal: iptal.signal,
        });
        if (liste.length === 0) {
          tamamlandi = true;
          break;
        }

        let yeniGoruldu = false;
        for (const guncelleme of liste) {
          if (this.#sonUpdateId !== undefined && guncelleme.update_id <= this.#sonUpdateId) continue;
          yeniGoruldu = true;
          guncellemeSayisi++;
          const sonuc = await this.#guncellemeIsle(guncelleme, true);
          if (sonuc.eylem) islenenEylemSayisi++;
          if (sonuc.tekrar) break tur; // sıra korunur: kalanlar yeniden denemeden sonra
        }
        if (!yeniGoruldu && this.#sonUpdateId === oncekiSon) {
          tamamlandi = true;
          break;
        }
      }
    } catch (hata) {
      if (!iptal.signal.aborted) throw hata; // durdur() iptali dışındaki hatalar çağırana gider
    } finally {
      this.#bosaltmaIptalleri.delete(iptal);
      if (bekletildi) {
        this.#bosaltmaBekliyor = false;
        this.#devamCoz?.();
        this.#devamCoz = undefined;
      }
      if (gecici !== undefined) await kilitBirak(gecici);
    }
    return { guncellemeSayisi, islenenEylemSayisi, sonUpdateId: this.#sonUpdateId, tamamlandi };
  }

  async #durumYukle(): Promise<void> {
    if (this.#durumYuklendi) return;
    this.#sonUpdateId = await this.#sec.durumDeposu.sonUpdateIdOku();
    this.#durumYuklendi = true;
  }

  async #pollDongusu(): Promise<void> {
    while (!this.#durduruldu) {
      if (this.#bosaltmaBekliyor) {
        await new Promise<void>(coz => {
          this.#devamCoz = coz;
        });
        continue;
      }

      const iptal = new AbortController();
      this.#aktifPollIptal = iptal;
      let turBitir!: () => void;
      this.#aktifTurSozu = new Promise<void>(coz => {
        turBitir = coz;
      });

      try {
        const liste = await this.#sec.istemci.getUpdates({
          ...(this.#sonUpdateId !== undefined ? { offset: this.#sonUpdateId + 1 } : {}),
          timeout: this.#pollTimeoutSn,
          allowedUpdates: this.#allowedUpdates,
          sinyal: iptal.signal,
        });
        this.#sec.onPoll?.('basari', this.#simdiFn());
        for (const guncelleme of liste) {
          if (this.#durduruldu) break;
          const sonuc = await this.#guncellemeIsle(guncelleme, false);
          if (sonuc.tekrar) {
            // Geçici işleme hatası: imleç ilerlemedi; kısa bekleyip aynı güncellemeden yeniden başla.
            await this.#bekleFn(this.#hataBeklemeMs, iptal.signal).catch(() => undefined);
            break;
          }
        }
      } catch (hata) {
        if (!this.#durduruldu && iptal.signal.reason !== BOSALTMA_IPTALI) {
          this.#sec.onPoll?.('hata', this.#simdiFn());
          this.#hataBildir(hata);
          const bekleMs =
            hata instanceof TelegramHizSiniriHatasi
              ? Math.min(hata.retryAfterSn * 1000, EN_COK_HIZ_BEKLEME_MS)
              : this.#hataBeklemeMs;
          await this.#bekleFn(bekleMs, iptal.signal).catch(() => undefined);
        }
      } finally {
        if (this.#aktifPollIptal === iptal) this.#aktifPollIptal = undefined;
        turBitir();
      }
    }
  }

  async #guncellemeIsle(guncelleme: TelegramGuncelleme, uyanisBosaltmasi: boolean): Promise<GuncellemeSonucu> {
    const id = guncelleme.update_id;
    if (this.#sonUpdateId !== undefined && id <= this.#sonUpdateId) return { eylem: false, tekrar: false };

    if (guncelleme.message !== undefined && this.#sec.komutIsleyici !== undefined) {
      // En çok bir kez: imleç komut yürütülmeden önce kalıcı yazılır (çökme sonrası replay yürütmez).
      this.#sonUpdateId = id;
      await this.#sec.durumDeposu.sonUpdateIdYaz(id);
      const s = await this.#sec.komutIsleyici.isle(guncelleme.message, id, uyanisBosaltmasi)
        .catch((hata: unknown) => { this.#hataBildir(hata); return { yurutuldu: false }; });
      return { eylem: s.yurutuldu, tekrar: false };
    }
    let eylem = false;
    if (guncelleme.callback_query !== undefined && this.#dugmeDinler()) {
      const sonuc = await this.#callbackIsle(guncelleme.callback_query, id, uyanisBosaltmasi);
      if (sonuc.tekrar) {
        const deneme = (this.#denemeSayaci.get(id) ?? 0) + 1;
        if (deneme < this.#enFazlaDeneme) {
          this.#denemeSayaci.set(id, deneme);
          return { eylem: false, tekrar: true };
        }
        // Zehirli güncelleme: tüm denemeler tükendi, döngüyü kilitlememek için atla.
        this.#hataBildir(new Error(`update_id ${id} ${deneme} denemede işlenemedi; atlandı`));
      }
      eylem = sonuc.eylem;
    }
    this.#denemeSayaci.delete(id);
    // Metin mesajları (guncelleme.message) yok sayılır; yalnız offset ilerletilir.
    // İmleç YALNIZ kalıcı sonuçtan sonra ilerler.
    this.#sonUpdateId = id;
    await this.#sec.durumDeposu.sonUpdateIdYaz(id);
    return { eylem, tekrar: false };
  }

  async #callbackIsle(cb: TelegramCallbackQuery, updateId: number, uyanisBosaltmasi: boolean): Promise<GuncellemeSonucu> {
    let yanitMetni: string | undefined;
    let eylemIslendi = false;
    try {
      const chat = cb.message?.chat;
      // Alanı eksik yük fail-closed reddedilir (plan §21.4).
      const yetkili = chat !== undefined && chat.id === this.#sec.izinliChatId && chat.type === 'private' &&
        cb.from.id === this.#sec.izinliFromId && cb.from.is_bot !== true;

      if (!yetkili) {
        this.#sec.onReddedilen?.('yetkisiz', updateId);
        return { eylem: false, tekrar: false };
      }
      if (typeof cb.data !== 'string' || cb.data.length === 0) {
        this.#sec.onReddedilen?.('bos_veri', updateId);
        yanitMetni = 'Geçersiz istek';
        return { eylem: false, tekrar: false };
      }

      // K3 onay kartı: jeton köprüde eylemden önce tüketilir; null ise jeton onun değil.
      const ek = this.#sec.ekCallback === undefined ? null : await this.#sec.ekCallback(cb, { updateId, uyanisBosaltmasi });
      if (ek !== null) {
        eylemIslendi = true;
        yanitMetni = ek.yanit;
        await this.#dugmeleriKaldir(chat.id, cb.message?.message_id);
        return { eylem: true, tekrar: false };
      }
      if (this.#sec.dugmeYaniti !== true) {
        this.#sec.onReddedilen?.('bulunamadi', updateId);
        yanitMetni = 'Geçersiz veya kullanılmış';
        return { eylem: false, tekrar: false };
      }
      // Jeton tüketimi ve eylem (hatırlatma durum geçişi) TEK atomik işlemde: eylem fırlarsa jeton
      // tüketilmemiş kalır; süreç ortada ölürse ikisi de yazılmamıştır (ayrı geriAc telafisi yok).
      const sonuc = await this.#sec.jetonCozucu.cozVeUygula(cb.data, this.#simdiFn(), cozum => {
        const gecis = this.#sec.onEylem({
          fireId: cozum.fireId,
          revision: cozum.revision,
          action: cozum.action,
          updateId,
          chatId: chat.id,
          messageId: cb.message?.message_id,
          uyanisBosaltmasi,
        });
        return gecis instanceof Promise ? gecis.then(() => cozum.action) : cozum.action;
      });
      if (!sonuc.ok) {
        this.#sec.onReddedilen?.(sonuc.neden, updateId);
        yanitMetni = 'Geçersiz veya kullanılmış';
        return { eylem: false, tekrar: false };
      }
      eylemIslendi = true;
      yanitMetni = sonuc.deger === 'aldim' ? 'Kaydedildi' : 'Ertelendi';

      await this.#dugmeleriKaldir(chat.id, cb.message?.message_id);
      return { eylem: true, tekrar: false };
    } catch (hata) {
      this.#hataBildir(hata);
      yanitMetni = 'İşlenemedi';
      if (eylemIslendi) return { eylem: true, tekrar: false };
      // Atomik işlem geri alındı: jeton tüketilmemiş, güncelleme yeniden denenir.
      return { eylem: false, tekrar: true };
    } finally {
      // Sonuç ne olursa olsun HER callback_query için answerCallbackQuery gider.
      await this.#sec.istemci
        .answerCallbackQuery({
          callbackQueryId: cb.id,
          ...(yanitMetni !== undefined ? { text: yanitMetni } : {}),
        })
        .catch(hata => this.#hataBildir(hata));
    }
  }

  async #dugmeleriKaldir(chatId: number, messageId: number | undefined): Promise<void> {
    if (!this.#dugmeKaldir || messageId === undefined) return;
    await this.#sec.istemci
      .editMessageReplyMarkup({ chatId, messageId, replyMarkup: { inline_keyboard: [] } })
      .catch(hata => this.#hataBildir(hata));
  }

  #hataBildir(hata: unknown): void {
    const ham = hata instanceof Error ? hata.message : String(hata);
    this.#sec.onHata?.(new Error(agMetniGizle(ham)));
  }
}

// Telegram gelen dinleyici tipleri ve küçük yardımcılar (gelen.ts'den ayrıldı; dosya boyu sınırı).
import { resolve, sep } from 'node:path';
import type { BekleFn, TelegramCallbackQuery, TelegramIstemci } from './istemci.js';
import type { EylemTuru, JetonCozucu, JetonRetNedeni } from './jeton.js';
import type { TelegramKomutIsleyici } from './komut.js';

/** yollar.ts'in geliştirme veri dizini adı (plan §10.1). */
export const GELISTIRME_DIZIN_ADI = 'MeanvalOfis-gelistirme';

/** Veri dizini geliştirme ad alanına ait mi (plan §10.1: yollar.ts `MeanvalOfis-gelistirme`). */
export function gelistirmeVeriDiziniMi(yol: string): boolean {
  return resolve(yol).split(sep).includes(GELISTIRME_DIZIN_ADI);
}

/** Ek düğme işleyicisi (K3 onay kartları): null → jeton onun değil, hatırlatma yoluna kalır. */
export type EkCallback = (
  cb: TelegramCallbackQuery, baglam: { updateId: number; uyanisBosaltmasi: boolean },
) => Promise<{ yanit: string } | null>;

export interface TelegramDurumDeposu {
  sonUpdateIdOku(): number | undefined | Promise<number | undefined>;
  sonUpdateIdYaz(updateId: number): void | Promise<void>;
}

export interface CallbackEylemOlayi {
  fireId: string;
  revision: number;
  action: EylemTuru;
  updateId: number;
  chatId: number;
  messageId: number | undefined;
  uyanisBosaltmasi: boolean;
}

export type AtlamaNedeni = 'gelistirme_kapali' | 'dugme_yaniti_kapali' | 'kapaniyor';

export interface UyanisBosaltSonucu {
  guncellemeSayisi: number;
  islenenEylemSayisi: number;
  sonUpdateId: number | undefined;
  /** false: geçici hata/iptal yüzünden bekleyen güncelleme kaldı (kaçırıldı hesabı için bekle). */
  tamamlandi: boolean;
  /** Ön koşul sağlanmadığı için hiç getUpdates yapılmadıysa nedeni. */
  atlandi?: AtlamaNedeni;
}

export type BaslatSonucu =
  | { baslatildi: true }
  | { baslatildi: false; neden: 'gelistirme_kapali' | 'dugme_yaniti_kapali' | 'zaten_calisiyor' };

export interface TelegramGelenSecenekleri {
  istemci: TelegramIstemci;
  durumDeposu: TelegramDurumDeposu;
  jetonCozucu: JetonCozucu;
  izinliChatId: number;
  izinliFromId: number;
  /** Kasa kullanılıyorsa kalıcı hatırlatma geçişi senkron tamamlanır. */
  onEylem: (olay: CallbackEylemOlayi) => void | Promise<void>;
  /** Düğme yanıtı açık mı. Varsayılan KAPALI (yapılandırma varsayılanıyla aynı): yalnız açıkça `true` ise döngü/boşaltma çalışır. */
  dugmeYaniti?: boolean;
  /** Tek dinleyici kilidi ve geliştirme dizini kontrolü için veri dizini. */
  veriDizini?: string;
  /** Geliştirme kipinde varsayılan kapalıdır (bayrakla açılır). */
  gelistirmeModu?: boolean;
  /** Geliştirme veri dizininde dinleyiciyi bilerek açma bayrağı (varsayılan: false). */
  gelistirmedeEtkinlestir?: boolean;
  /** M13 gelen komutlar (`telegram.gelenKomutlar`); verilmezse metin mesajları yok sayılır. */
  komutIsleyici?: Pick<TelegramKomutIsleyici, 'isle' | 'baslangicIsaretle'>;
  /** K3 onay kartı düğmeleri; verilirse callback_query dinlenir (allowlist gelen.ts'te). */
  ekCallback?: EkCallback;
  /** Başarılı eylem sonrası düğmeleri kaldır (varsayılan: true). */
  dugmeKaldir?: boolean;
  pollTimeoutSn?: number;
  hataBeklemeMs?: number;
  enFazlaBosaltmaTuru?: number;
  /** Bir güncellemenin geçici hatada en çok kaç kez denenip sonra atlanacağı (varsayılan: 3). */
  enFazlaIslemeDenemesi?: number;
  simdiFn?: () => number;
  bekleFn?: BekleFn;
  onHata?: (hata: Error) => void;
  /** Her long-poll getUpdates sonucunda (bağlantı durumu için; boşaltma turları sayılmaz). */
  onPoll?: (sonuc: 'basari' | 'hata', an: number) => void;
  onReddedilen?: (neden: 'yetkisiz' | 'bos_veri' | JetonRetNedeni, updateId: number) => void;
}


// Telegram gelen komutlar (plan §21.4, M13): yalnız `/durum` ve `/çalıştır <proje>`.
// Özel sohbet + chat.id + from.id allowlist, komut TTL (120 sn), kişi başı hız sınırı; kapalıyken
// (downtime) ya da uyanış boşaltmasında gelen `/çalıştır` yürütülmez. update_id tekilleştirmesi
// tek getUpdates döngüsündedir (gelen.ts): imleç komut yürütülmeden ÖNCE kalıcı yazılır.
// `yetkili` verilirse PIN oturumlu komutlar (yetkili.ts) aynı korumalardan geçerek dallanır.
import type { TelegramInlineKeyboardMarkup, TelegramMesaj } from './istemci.js';
import { yetkiliAyristir, type YetkiliAyrisim, type YetkiliKomutlar, type YetkiliYanit } from './yetkili.js';

/** Proje kimliği: ofis.yaml `Kimlik` deseni; boşluk, `/`, `:`, kabuk karakteri ve URL taşıyamaz. */
const PROJE = '[A-Za-z0-9][A-Za-z0-9._-]{0,99}';
const BOT_ADI = '(?:@[A-Za-z0-9_]{5,64})?';
const DURUM = new RegExp(`^/durum${BOT_ADI}$`);
const CALISTIR = new RegExp(`^/(?:çalıştır|calistir)${BOT_ADI} (${PROJE})$`);
/** Kontrol karakteri, görünmez biçim karakteri ya da satır sonu içeren metin komut sayılmaz. */
const GIZLI = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const SAAT_PAYI_MS = 30_000;
const EN_UZUN = 200;

export type KomutAyrisimi = { tur: 'durum' } | { tur: 'calistir'; projeId: string } | { tur: 'gecersiz' } | { tur: 'komut_degil' };

/** Metni katı biçimde ayrıştırır: ek argüman, prompt, yol, URL ya da gizli karakter → geçersiz. */
export function komutAyristir(metin: unknown): KomutAyrisimi {
  if (typeof metin !== 'string' || !metin.startsWith('/')) return { tur: 'komut_degil' };
  if (metin.length > EN_UZUN || GIZLI.test(metin)) return { tur: 'gecersiz' };
  const nfc = metin.normalize('NFC');
  if (DURUM.test(nfc)) return { tur: 'durum' };
  const e = CALISTIR.exec(nfc);
  return e?.[1] === undefined ? { tur: 'gecersiz' } : { tur: 'calistir', projeId: e[1] };
}

export type UzaktanCalistirSonucu =
  | 'baslatildi' | 'zaten_calisiyor' | 'bilinmeyen_proje' | 'uzaktan_kapali' | 'masaustu_karti' | 'hata';

export type KomutRetNedeni =
  | 'yetkisiz' | 'iletilmis' | 'gecersiz_komut' | 'eski' | 'ileri_tarih' | 'kapaliyken_geldi' | 'hiz_siniri';

export interface KomutSonucu {
  yurutuldu: boolean;
  tur?: 'durum' | 'calistir' | 'giris' | 'cikis' | 'gorev';
  neden?: KomutRetNedeni;
  calistir?: UzaktanCalistirSonucu;
}

export interface KomutIsleyiciSecenekleri {
  izinliChatId: number;
  izinliFromId: number;
  /** `/durum`: son Şu An anlık görüntüsünden sabit şablon (AI çağrısı yok). */
  durumMetni: () => string | Promise<string>;
  /** `/çalıştır`: envanter + uzaktan açık profil denetimini çağıran yapar; argüman yalnız proje kimliği. */
  calistir: (projeId: string) => Promise<UzaktanCalistirSonucu>;
  yanitla: (chatId: number, metin: string, dugmeler?: TelegramInlineKeyboardMarkup) => Promise<void>;
  /** PIN oturumlu tam yetki (K3); verilmezse davranış oturumsuz yolla birebir aynı. */
  yetkili?: YetkiliKomutlar;
  /** `/giris` mesajını siler (deleteMessage); false: silinemedi (kullanıcı uyarılır). */
  mesajSil?: (chatId: number, messageId: number) => Promise<boolean>;
  simdiFn?: () => number;
  /** Komut ömrü (sn); varsayılan 120. */
  ttlSn?: number;
  /** Kişi başı hız sınırı; varsayılan 60 sn'de 5 komut. */
  hizSiniri?: { adet: number; pencereMs: number };
  onReddedilen?: (neden: KomutRetNedeni, updateId: number) => void;
}

const PIN_SILINEMEDI = 'PIN mesajı silinemedi; sohbetten elle sil, gerekirse PIN’i masaüstünden değiştir.';

const CALISTIR_YANITI: Record<UzaktanCalistirSonucu, string> = {
  baslatildi: 'Başlatıldı.',
  zaten_calisiyor: 'Zaten çalışıyor.',
  bilinmeyen_proje: 'Bilinmeyen proje.',
  uzaktan_kapali: 'Bu proje uzaktan başlatmaya açık değil.',
  masaustu_karti: 'Masaüstü onayı gerekiyor; kart masaüstünde açıldı.',
  hata: 'Başlatılamadı.',
};

/** Yönlendirilmiş, başka bot aracılı ya da kanal adına gelen mesaj kullanıcının kendi komutu değildir. */
function aracili(m: TelegramMesaj): boolean {
  return m.forward_origin !== undefined || m.forward_from !== undefined || m.forward_from_chat !== undefined
    || m.forward_date !== undefined || m.via_bot !== undefined || m.sender_chat !== undefined;
}

export class TelegramKomutIsleyici {
  readonly #s: KomutIsleyiciSecenekleri;
  readonly #simdi: () => number;
  readonly #ttlMs: number;
  readonly #hiz: { adet: number; pencereMs: number };
  readonly #gecmis = new Map<number, number[]>();
  /** Oturumlu hız aşımı uyarısı: pencere başına bir kez. */
  readonly #hizUyarisi = new Map<number, number>();
  /** Arka planda süren GM planlamaları (dinleyici döngüsünü bekletmez). */
  readonly #arkaIsler = new Set<Promise<void>>();
  #baslangicMs: number;

  constructor(s: KomutIsleyiciSecenekleri) {
    this.#s = s;
    this.#simdi = s.simdiFn ?? Date.now;
    this.#ttlMs = Math.max(1, s.ttlSn ?? 120) * 1000;
    this.#hiz = s.hizSiniri ?? { adet: 5, pencereMs: 60_000 };
    this.#baslangicMs = this.#simdi();
  }

  /** Dinleyici başlarken çağrılır: bundan önce gönderilmiş `/çalıştır` (downtime) yürütülmez. */
  baslangicIsaretle(): void {
    this.#baslangicMs = this.#simdi();
  }

  #ret(neden: KomutRetNedeni, updateId: number): KomutSonucu {
    this.#s.onReddedilen?.(neden, updateId);
    return { yurutuldu: false, neden };
  }

  #hizAsildi(fromId: number, simdi: number): boolean {
    const liste = (this.#gecmis.get(fromId) ?? []).filter(t => simdi - t < this.#hiz.pencereMs);
    liste.push(simdi);
    this.#gecmis.set(fromId, liste);
    return liste.length > this.#hiz.adet;
  }

  /** Arka plandaki GM görev yanıtlarının bitmesini bekler (test ve kapanış). */
  async arkaIslerBitti(): Promise<void> {
    while (this.#arkaIsler.size > 0) await Promise.all([...this.#arkaIsler]);
  }

  #arkayaAl(is: Promise<void>): void {
    const p = is.catch(() => undefined).finally(() => this.#arkaIsler.delete(p));
    this.#arkaIsler.add(p);
  }

  /** Oturum açıkken hız aşımı sessiz kalmaz: pencere başına bir uyarı. */
  async #hizReddi(m: TelegramMesaj, fromId: number, simdi: number, updateId: number, oturumlu: boolean): Promise<KomutSonucu> {
    const son = this.#hizUyarisi.get(fromId);
    if (oturumlu && (son === undefined || simdi - son >= this.#hiz.pencereMs)) {
      this.#hizUyarisi.set(fromId, simdi);
      await this.#s.yanitla(m.chat.id, 'Çok hızlı; biraz sonra yeniden gönder.');
    }
    return this.#ret('hiz_siniri', updateId);
  }

  /** TTL ve ileri tarih denetimi; geçerse gönderim anı (ms). */
  async #zaman(m: TelegramMesaj, simdi: number, updateId: number, yanit: (s: string) => Promise<void>): Promise<number | KomutSonucu> {
    const gonderim = typeof m.date === 'number' && Number.isFinite(m.date) ? m.date * 1000 : null;
    if (gonderim === null || simdi - gonderim > this.#ttlMs) {
      await yanit('Komutun süresi doldu; yürütülmedi.');
      return this.#ret('eski', updateId);
    }
    if (gonderim - simdi > SAAT_PAYI_MS) return this.#ret('ileri_tarih', updateId);
    return gonderim;
  }

  /** Telegram tarihi saniye çözünürlüğünde: başlangıçla aynı saniyedeki komut kabul edilir. */
  #kapaliyken(gonderim: number, uyanisBosaltmasi: boolean): boolean {
    return uyanisBosaltmasi || gonderim < Math.floor(this.#baslangicMs / 1000) * 1000;
  }

  async isle(m: TelegramMesaj, updateId: number, uyanisBosaltmasi: boolean): Promise<KomutSonucu> {
    const yetkili = m.chat.id === this.#s.izinliChatId && m.chat.type === 'private'
      && m.from !== undefined && m.from.id === this.#s.izinliFromId && m.from.is_bot !== true;
    // Yetkisiz göndericiye yanıt verilmez (bot varlığı/allowlist sızmaz).
    if (!yetkili || m.from === undefined) return this.#ret('yetkisiz', updateId);
    const y = this.#s.yetkili;
    if (y !== undefined) {
      const ya = yetkiliAyristir(m.text);
      if (ya.tur === 'giris' || ya.tur === 'giris_bozuk') return this.#giris(m, m.from.id, ya, y, updateId, uyanisBosaltmasi);
      if (ya.tur === 'cikis' || (ya.tur !== 'yok' && y.acikMi(false))) {
        return this.#oturumlu(m, m.from.id, ya, y, updateId, uyanisBosaltmasi);
      }
    }
    const ayrisim = komutAyristir(m.text);
    if (ayrisim.tur === 'komut_degil') return { yurutuldu: false };
    if (aracili(m)) return this.#ret('iletilmis', updateId);
    const simdi = this.#simdi();
    if (this.#hizAsildi(m.from.id, simdi)) return this.#ret('hiz_siniri', updateId);
    const yanit = (metin: string): Promise<void> => this.#s.yanitla(m.chat.id, metin);
    if (ayrisim.tur === 'gecersiz') {
      await yanit('Geçersiz komut. Yalnız /durum ve /çalıştır <proje> (argümansız).');
      return this.#ret('gecersiz_komut', updateId);
    }
    const gonderim = await this.#zaman(m, simdi, updateId, yanit);
    if (typeof gonderim !== 'number') return gonderim;
    if (ayrisim.tur === 'durum') {
      await yanit((await this.#s.durumMetni()).slice(0, 3500));
      return { yurutuldu: true, tur: 'durum' };
    }
    if (this.#kapaliyken(gonderim, uyanisBosaltmasi)) {
      await yanit('Ofis kapalıyken gelen /çalıştır yürütülmez; yeniden gönder.');
      return this.#ret('kapaliyken_geldi', updateId);
    }
    let sonuc: UzaktanCalistirSonucu;
    try {
      sonuc = await this.#s.calistir(ayrisim.projeId);
    } catch {
      sonuc = 'hata';
    }
    await yanit(CALISTIR_YANITI[sonuc]);
    return { yurutuldu: sonuc === 'baslatildi', tur: 'calistir', calistir: sonuc };
  }

  async #yanitGonder(chatId: number, r: YetkiliYanit): Promise<void> {
    await this.#s.yanitla(chatId, r.metin.slice(0, 3500), ...(r.dugmeler === undefined ? [] : [r.dugmeler]));
    await r.sonra?.().catch(() => undefined);
  }

  /** `/giris`: İLK İŞ mesaj silinir (bozuk/süresi dolmuş dahil); aracılı mesaj ne silinir ne yanıtlanır. */
  async #giris(m: TelegramMesaj, fromId: number, ya: Extract<YetkiliAyrisim, { tur: 'giris' | 'giris_bozuk' }>,
    y: YetkiliKomutlar, updateId: number, uyanisBosaltmasi: boolean): Promise<KomutSonucu> {
    if (aracili(m)) return this.#ret('iletilmis', updateId);
    const sil = this.#s.mesajSil;
    const silindi = sil === undefined ? true : await sil(m.chat.id, m.message_id).catch(() => false);
    const uyari = silindi ? '' : `\n${PIN_SILINEMEDI}`;
    const simdi = this.#simdi();
    if (this.#hizAsildi(fromId, simdi)) {
      if (!silindi) await this.#s.yanitla(m.chat.id, PIN_SILINEMEDI);
      return this.#ret('hiz_siniri', updateId);
    }
    const yanit = (metin: string): Promise<void> => this.#s.yanitla(m.chat.id, `${metin}${uyari}`);
    if (ya.tur === 'giris_bozuk') {
      await yanit('Geçersiz giriş. Biçim: /giris <PIN> (4-12 rakam).');
      return this.#ret('gecersiz_komut', updateId);
    }
    const gonderim = await this.#zaman(m, simdi, updateId, yanit);
    if (typeof gonderim !== 'number') return gonderim;
    if (this.#kapaliyken(gonderim, uyanisBosaltmasi)) {
      await yanit('Ofis kapalıyken gelen /giris yürütülmez; yeniden gönder.');
      return this.#ret('kapaliyken_geldi', updateId);
    }
    const r = await y.giris(ya.pin);
    await this.#yanitGonder(m.chat.id, { ...r, metin: `${r.metin}${uyari}` });
    return { yurutuldu: true, tur: 'giris' };
  }

  /** Oturum açıkken (ya da `/cikis`): aynı korumalar, sonra yetkili yürütme. */
  async #oturumlu(m: TelegramMesaj, fromId: number, ya: Exclude<YetkiliAyrisim, { tur: 'giris' | 'giris_bozuk' | 'yok' }>,
    y: YetkiliKomutlar, updateId: number, uyanisBosaltmasi: boolean): Promise<KomutSonucu> {
    if (aracili(m)) return this.#ret('iletilmis', updateId);
    const simdi = this.#simdi();
    if (this.#hizAsildi(fromId, simdi)) return this.#hizReddi(m, fromId, simdi, updateId, y.acikMi(false));
    const yanit = (metin: string): Promise<void> => this.#s.yanitla(m.chat.id, metin);
    if (ya.tur === 'serbest_gizli') {
      await yanit('Mesajda görünmez karakter var; yeniden yaz.');
      return this.#ret('gecersiz_komut', updateId);
    }
    const gonderim = await this.#zaman(m, simdi, updateId, yanit);
    if (typeof gonderim !== 'number') return gonderim;
    if (ya.tur === 'cikis') {
      await yanit(y.cikis());
      return { yurutuldu: true, tur: 'cikis' };
    }
    // Oturumlu her komut boşta sayacını yeniler; arada kapandıysa eski yol geçerli.
    const acik = y.acikMi();
    if (ya.tur === 'durum') {
      // Oturumlu /durum bekleyen kartları da (yeniden) gönderir.
      if (acik) await this.#yanitGonder(m.chat.id, y.durum());
      else await yanit((await this.#s.durumMetni()).slice(0, 3500));
      return { yurutuldu: true, tur: 'durum' };
    }
    if (!acik) return { yurutuldu: false };
    if (this.#kapaliyken(gonderim, uyanisBosaltmasi)) {
      await yanit('Ofis kapalıyken gelen komut yürütülmez; yeniden gönder.');
      return this.#ret('kapaliyken_geldi', updateId);
    }
    if (ya.tur === 'serbest') {
      // GM planlaması uzun sürebilir: dinleyici /cikis ve düğmeleri işlemeye devam eder.
      await yanit('Genel müdüre iletildi; plan hazırlanıyor.');
      const chatId = m.chat.id;
      this.#arkayaAl(y.gorev(ya.metin).then((r) => this.#yanitGonder(chatId, r)));
      return { yurutuldu: true, tur: 'gorev' };
    }
    await yanit(await y.calistir(ya.projeId, ya.profilId));
    return { yurutuldu: true, tur: 'calistir' };
  }
}

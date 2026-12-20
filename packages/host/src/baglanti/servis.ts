// Bağlantılar servisi: bot token'ı, sohbet eşleme, PIN ve Coolify token'larını doğrulayıp
// Keychain'e yazar. Hiçbir sonuç ve hata mesajı sır ya da ham gövde taşımaz; IpcHatasi
// mesajları sabit Türkçe cümledir. Doğrulanmayan token yazılmaz.
import {
  BOT_TOKEN_DESENI, COOLIFY_TOKEN_DESENI, GOOGLE_ISTEMCI_ID_DESENI, GOOGLE_ISTEMCI_SIR_DESENI, sirKaydet, TELEGRAM_PIN_DESENI,
  type BaglantiDurumSonucu, type BaglantiEslemeBaslatSonucu, type BaglantiEslemeDurumSonucu,
  type BaglantiSirHedefi, type OfisYaml,
} from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import {
  SHOWCASE_DEFTER_ANAHTARI, SHOWCASE_OKUMA_ANAHTARI, SHOWCASE_YAZMA_ANAHTARI, type ShowcaseAnahtarAdi,
} from '../showcase/anahtar.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { CoolifyIstemcisi, CoolifyOkumaHatasi } from '../ortamlar/coolify/istemci.js';
import type { TelegramDurumDeposu } from '../telegram/gelenTipler.js';
import { sirAdi, type SirYazici } from './sirYazici.js';
import { botDogrula } from './telegramDogrula.js';
import { sohbetEtiketi, TelegramEsleme } from './telegramEsleme.js';

export interface BaglantiKurulumu {
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  sirYazici: SirYazici;
  /** Showcase (CRM/finans) anahtarı okuyucusu; değer yalnız var/yok'a indirgenir. */
  showcaseAnahtarOku?: (ad: ShowcaseAnahtarAdi) => string | null | Promise<string | null>;
  /** Geliştirme host'u: anahtarlar `ofis.dev.*` adıyla okunur; ekran kurulum komutuna `--gelistirme` ekler. */
  showcaseGelistirme?: boolean;
  ag: FetchSarmal; // Telegram hedefli
  coolifySarmalKur: (panel: { id: string; url: string }) => Pick<FetchSarmal, 'cagir' | 'hedefTemelUrl'>;
  durumDeposu: (botKimligi: string) => TelegramDurumDeposu;
  veriDizini: string;
  dinleyiciDuraklat?: () => Promise<() => Promise<void>>;
  degisti?: () => void; // sır değişti: lead gelen döngüsünü yeniden değerlendirir
  telegramDinleme?: () => { dinleme: 'kapali' | 'dinliyor' | 'hatali' };
  oturumDurumu?: () => { durum: 'acik' | 'kapali' | 'kilitli' };
  pinOzetle: (pin: string) => string; // lead: telegram/pin.ts pinOzetiUret
  pinDegisti?: () => void; // lead: oturumu sıfırlar
  /** Kayıt modu: her Keychain yazımından ve eşleme başlangıcından hemen önce yeniden denetlenir. */
  kayitModuAcik?: () => boolean;
  /** Telegram askı anahtarı; kapalıyken bot/sohbet okunmaz, Telegram'a ağ çağrısı yok (PIN etkin kalır). */
  telegramAcik?: () => boolean;
  saat?: () => number;
  log?: (s: string) => void;
}

export interface BaglantiServisi {
  durum(): Promise<BaglantiDurumSonucu>;
  telegramBotYaz(token: string): Promise<{ botAdi: string }>;
  eslemeBaslat(): Promise<BaglantiEslemeBaslatSonucu>;
  eslemeDurum(id: string): BaglantiEslemeDurumSonucu;
  eslemeIptal(id: string): Promise<void>;
  pinAyarla(pin: string): void;
  coolifyYaz(p: { panelId: string; tur: 'okuma' | 'yazma'; token: string }): Promise<{ surum: string }>;
  googleIstemciYaz(p: { id: string; sir: string }): void;
  sirSil(hedef: BaglantiSirHedefi): void;
  kapat(): Promise<void>;
}

type VarYok = 'var' | 'yok' | 'gecersiz';

const SOHBET = /^[1-9][0-9]{0,15}$/;
const PANEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function botKimligi(token: string): string {
  return token.split(':')[0] ?? '';
}

function hata(kod: string, mesaj: string): IpcHatasi {
  return new IpcHatasi(kod, mesaj);
}

export function baglantiServisiKur(k: BaglantiKurulumu): BaglantiServisi {
  const saat = k.saat ?? Date.now;
  const botAdlari = new Map<string, string>();
  const denenenBotlar = new Set<string>();

  const telegramAcik = (): boolean => k.telegramAcik?.() !== false;
  const telegramDenetle = (): void => {
    if (!telegramAcik()) throw hata('telegram_erisilemedi', 'Telegram kapalı');
  };

  const kayitDenetle = (): void => {
    if (k.kayitModuAcik?.() === true) throw hata('kayit_modu', 'Bağlantılar kayıt modunda kapalı');
  };

  /** Panel hâlâ aynı onaylı adreste mi (ağ çağrısı sürerken YAML değişebilir). */
  const panelAyni = (p: { id: string; url: string }): boolean =>
    k.etkin()?.ortamlar?.coolify?.find((x) => x.id === p.id)?.url === p.url;

  const yaz = (hedef: BaglantiSirHedefi, deger: string): void => {
    // Ağ beklenirken kayıt modu açılmış olabilir: yazım anında yeniden denetlenir.
    kayitDenetle();
    try {
      k.sirYazici.yaz(sirAdi(hedef, k.etkin()), deger);
    } catch {
      throw hata('keychain_yazilamadi', 'Sır Keychain’e yazılamadı');
    }
  };

  const esleme = new TelegramEsleme({
    ag: k.ag, veriDizini: k.veriDizini, durumDeposu: k.durumDeposu, saat,
    sohbetYaz: (kimlik) => yaz({ tur: 'telegram.sohbet' }, kimlik),
    // Kilit bırakılıp dinleyici geri açıldıktan sonra: gelen döngüsü yeni sohbetle değerlendirilir.
    eslendi: () => k.degisti?.(),
    ...(k.dinleyiciDuraklat !== undefined ? { dinleyiciDuraklat: k.dinleyiciDuraklat } : {}),
    ...(k.log !== undefined ? { log: k.log } : {}),
  });

  /** Sır okuma; okunamazsa 'hata'. Değer yalnız bu kapsamda kalır. */
  const oku = async (hedef: BaglantiSirHedefi): Promise<string | null | 'hata'> => {
    try {
      const deger = (await k.sirOku(sirAdi(hedef, k.etkin())))?.trim();
      return deger !== undefined && deger.length > 0 ? deger : null;
    } catch {
      return 'hata';
    }
  };

  const varYok = (deger: string | null | 'hata', desen: RegExp): VarYok => {
    if (deger === null) return 'yok';
    return deger !== 'hata' && desen.test(deger) ? 'var' : 'gecersiz';
  };

  const botAdiBul = async (token: string, tekDeneme: boolean): Promise<string | null> => {
    const id = botKimligi(token);
    const onbellek = botAdlari.get(id);
    if (onbellek !== undefined) return onbellek;
    if (tekDeneme && denenenBotlar.has(id)) return null;
    denenenBotlar.add(id);
    const sonuc = await botDogrula(k.ag, token);
    if (typeof sonuc === 'string') {
      if (tekDeneme) return null;
      throw sonuc === 'reddetti'
        ? hata('telegram_reddetti', 'Telegram bu bot token’ını kabul etmedi')
        : hata('telegram_erisilemedi', 'Telegram’a şu an erişilemiyor');
    }
    if (String(sonuc.id) !== id) {
      if (tekDeneme) return null;
      throw hata('telegram_reddetti', 'Telegram bu bot token’ını kabul etmedi');
    }
    botAdlari.set(id, sonuc.kullaniciAdi);
    return sonuc.kullaniciAdi;
  };

  return {
    async durum() {
      const veri = k.etkin();
      const tg = veri?.telegram;
      const acik = telegramAcik();
      const [bot, sohbet, pin] = await Promise.all([
        acik ? oku({ tur: 'telegram.bot' }) : null, acik ? oku({ tur: 'telegram.sohbet' }) : null, oku({ tur: 'telegram.pin' }),
      ]);
      const botDurumu = varYok(bot, BOT_TOKEN_DESENI);
      const sohbetDurumu = varYok(sohbet, SOHBET);
      let botAdi: string | null = null;
      if (botDurumu === 'var' && typeof bot === 'string') {
        sirKaydet(bot);
        botAdi = await botAdiBul(bot, true).catch(() => null);
      }
      const paneller = (veri?.ortamlar?.coolify ?? [])
        .filter((p) => PANEL.test(p.id) && p.kurum.length <= 200).slice(0, 50);
      const coolify = await Promise.all(paneller.map(async (p) => ({
        panelId: p.id, kurumId: p.kurum,
        okuma: varYok(await oku({ tur: 'coolify', panelId: p.id, anahtar: 'okuma' }), COOLIFY_TOKEN_DESENI),
        yazma: varYok(await oku({ tur: 'coolify', panelId: p.id, anahtar: 'yazma' }), COOLIFY_TOKEN_DESENI),
      })));
      const showcaseOku = k.showcaseAnahtarOku;
      const showcaseVar = async (ad: ShowcaseAnahtarAdi): Promise<'var' | 'yok' | 'okunamadi'> => {
        try {
          const d = await showcaseOku?.(ad);
          return typeof d === 'string' && d.trim() !== '' ? 'var' : 'yok';
        } catch {
          return 'okunamadi'; // Keychain hatası "anahtar yok" değildir
        }
      };
      const showcase = showcaseOku === undefined ? undefined : {
        hedef: veri?.crm?.url ? ('var' as const) : ('yok' as const),
        okuma: await showcaseVar(SHOWCASE_OKUMA_ANAHTARI),
        yazma: await showcaseVar(SHOWCASE_YAZMA_ANAHTARI),
        defter: await showcaseVar(SHOWCASE_DEFTER_ANAHTARI),
        ...(k.showcaseGelistirme === true ? { gelistirme: true as const } : {}),
      };
      return {
        telegram: {
          // Dinleyici ve bildirimler YAML'daki sır adlarıyla açılır; ad yoksa kurulum eksik görünür.
          yapilandirma: tg === undefined ? 'yok' : tg.etkin !== true ? 'kapali' : !tg.sir || !tg.sohbetSir ? 'eksik' : 'etkin',
          bot: botDurumu,
          botAdi,
          sohbet: sohbetDurumu,
          sohbetEtiketi: sohbetDurumu === 'var' && typeof sohbet === 'string' ? sohbetEtiketi(sohbet) : null,
          pin: typeof pin === 'string' && pin.startsWith('s1.') ? 'var' : 'yok',
          dinleme: k.telegramDinleme?.().dinleme ?? 'kapali',
          oturum: k.oturumDurumu?.().durum ?? 'kapali',
        },
        coolify,
        google: await oku({ tur: 'google.istemci' }).then((v) => v === null || v === 'hata' ? 'yok' : 'var'),
        ...(showcase === undefined ? {} : { showcase }),
      };
    },

    async telegramBotYaz(token) {
      telegramDenetle();
      if (!BOT_TOKEN_DESENI.test(token)) throw hata('gecersiz_bicim', 'Bot token biçimi geçersiz');
      const sonuc = await botDogrula(k.ag, token);
      if (sonuc === 'reddetti' || (typeof sonuc === 'object' && String(sonuc.id) !== botKimligi(token))) {
        throw hata('telegram_reddetti', 'Telegram bu bot token’ını kabul etmedi');
      }
      if (sonuc === 'erisilemedi') throw hata('telegram_erisilemedi', 'Telegram’a şu an erişilemiyor');
      yaz({ tur: 'telegram.bot' }, token);
      sirKaydet(token);
      botAdlari.set(botKimligi(token), sonuc.kullaniciAdi);
      k.log?.('Telegram bot token’ı Keychain’e yazıldı');
      k.degisti?.();
      return { botAdi: sonuc.kullaniciAdi };
    },

    async eslemeBaslat() {
      telegramDenetle();
      const token = await oku({ tur: 'telegram.bot' });
      if (typeof token !== 'string' || token === 'hata' || !BOT_TOKEN_DESENI.test(token)) {
        throw hata('bot_yok', 'Önce bot token’ı kaydedilmeli');
      }
      sirKaydet(token);
      const kullaniciAdi = await botAdiBul(token, false);
      if (kullaniciAdi === null) throw hata('telegram_reddetti', 'Telegram bu bot token’ını kabul etmedi');
      kayitDenetle();
      return esleme.baslat({ token, kullaniciAdi });
    },

    eslemeDurum: (id) => esleme.durum(id),
    eslemeIptal: (id) => esleme.iptal(id),

    pinAyarla(pin) {
      if (!TELEGRAM_PIN_DESENI.test(pin)) throw hata('gecersiz_bicim', 'PIN 4-12 haneli rakam olmalı');
      let ozet: string;
      try {
        ozet = k.pinOzetle(pin);
      } catch {
        throw hata('keychain_yazilamadi', 'PIN özeti üretilemedi');
      }
      yaz({ tur: 'telegram.pin' }, ozet);
      k.log?.('Telegram PIN’i güncellendi');
      k.pinDegisti?.();
    },

    async coolifyYaz({ panelId, tur, token }) {
      if (!COOLIFY_TOKEN_DESENI.test(token)) throw hata('gecersiz_bicim', 'Coolify token biçimi geçersiz');
      const panel = k.etkin()?.ortamlar?.coolify?.find((p) => p.id === panelId);
      if (panel === undefined) throw hata('panel_yok', 'Bu panel ofis.yaml’da tanımlı değil');
      let surum: string;
      try {
        // Yazma token'ı da yalnız sürüm okumasıyla denenir; POST denenmez.
        surum = await new CoolifyIstemcisi(k.coolifySarmalKur(panel), panel.id, token, saat, () => panelAyni(panel)).surumOku();
      } catch (h) {
        if (h instanceof CoolifyOkumaHatasi && h.kod === 'yetki') {
          throw hata('coolify_reddetti', 'Coolify bu token’ı kabul etmedi');
        }
        throw hata('coolify_erisilemedi', 'Coolify paneline şu an erişilemiyor');
      }
      // Doğrulama eski adrese yapıldıysa token yeni hedef için yazılmaz.
      if (!panelAyni(panel)) throw hata('panel_degisti', 'Panel yapılandırması değişti; yeniden dene');
      yaz({ tur: 'coolify', panelId: panel.id, anahtar: tur }, token);
      sirKaydet(token);
      k.log?.(`Coolify ${tur} token’ı Keychain’e yazıldı (${panel.id})`);
      k.degisti?.();
      return { surum: surum.slice(0, 40) };
    },

    googleIstemciYaz({ id, sir }) {
      if (!GOOGLE_ISTEMCI_ID_DESENI.test(id) || !GOOGLE_ISTEMCI_SIR_DESENI.test(sir)) {
        throw hata('gecersiz_bicim', 'Google istemci bilgileri geçersiz');
      }
      yaz({ tur: 'google.istemci' }, `${id}:${sir}`);
      sirKaydet(sir);
      k.degisti?.();
    },

    sirSil(hedef) {
      kayitDenetle();
      if (hedef.tur === 'coolify' && k.etkin()?.ortamlar?.coolify?.some((p) => p.id === hedef.panelId) !== true) {
        throw hata('panel_yok', 'Bu panel ofis.yaml’da tanımlı değil');
      }
      try {
        k.sirYazici.sil(sirAdi(hedef, k.etkin()));
      } catch {
        throw hata('keychain_yazilamadi', 'Sır Keychain’den silinemedi');
      }
      if (hedef.tur === 'telegram.pin') k.pinDegisti?.();
      k.degisti?.();
    },

    kapat: () => esleme.kapat(),
  };
}

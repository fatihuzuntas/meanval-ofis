// Kişisel katman (v4 §27-§28): kasa (onaylı yapılandırmayla açılır/kapanır), abonelik + birleşik vade
// kaynağı, ilaç hatırlatması (Mac + Telegram) ve Telegram gelen döngüsü. Hiçbir kişisel modül etkin
// değilse kasa kapalıdır; Keychain'e, kisisel.db'ye ve Telegram'a dokunulmaz.
import type { OfisYaml } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import type { MacKanali } from '../bildirim/macKanali.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { VadeKasaKaynaklari } from '../finans/kayit.js';
import { KasaKilitli, type Kasa } from '../kisisel/kasa.js';
import { hatirlatmaServisiKur, type HatirlatmaServisi, type TelegramHatirlatmaHedefi } from '../kisisel/hatirlatma/bildirim.js';
import { telegramDurumDeposuKur } from '../kisisel/hatirlatma/depolar.js';
import type { OlayYazici } from '../olayYazici.js';
import type { KanalHedefi } from '../outbox/calisan.js';
import type { OutboxDeposu } from '../outbox/depo.js';
import type { OutboxPolitikasi } from '../outbox/politika.js';
import { TelegramDinlemeIzi } from '../telegram/baglanti.js';
import { gelistirmeVeriDiziniMi, TelegramGelenDinleyici } from '../telegram/gelen.js';
import { TelegramIstemci } from '../telegram/istemci.js';
import { TelegramKomutIsleyici } from '../telegram/komut.js';
import type { Tik } from '../zamanlayici/tik.js';
import type { VadeBirlestirSonucu } from '../vade/birlestir.js';
import { macVadeHedefi, macVadeSonucuBagla } from '../vade/macHedefi.js';
import type { OfisYollari } from '../yollar.js';
import { kasaGerekliMi, kasaKur } from './kasa.js';
import type { TelegramYetki } from './telegramYetki.js';
import type { UzaktanKomutKaynagi } from './uzaktanKomut.js';
import type { ServisDikisleri } from './tipler.js';

const SOHBET = /^-?[1-9]\d{0,15}$/;
const BOT = /^[0-9]+:[a-zA-Z0-9_-]+$/;

/** Etkin kasa; yapılandırma değişince açılır/kapanır. `vekil` hep aynı nesnedir (RPC'ler onu tutar). */
export interface KasaTutucu {
  al(): Kasa | null;
  readonly vekil: Kasa;
  denetle(veri: OfisYaml | null): void;
  kapat(): void;
}

export function kasaTutucuKur(yollar: OfisYollari, dikis: ServisDikisleri, log: (s: string) => void): KasaTutucu {
  let kasa: Kasa | null = null;
  const acik = (): Kasa => {
    if (kasa === null) throw new KasaKilitli();
    return kasa;
  };
  const vekil: Kasa = {
    get durum() { return kasa?.durum ?? 'kapali'; },
    planEkle: (...a) => acik().planEkle(...a),
    panelGorunumu: (...a) => acik().panelGorunumu(...a),
    bildirimMetni: (...a) => acik().bildirimMetni(...a),
    hatirlatma: () => acik().hatirlatma(),
    jetonDeposu: () => acik().jetonDeposu(),
    abonelik: () => acik().abonelik(),
    takvim: () => acik().takvim(),
    notlar: () => acik().notlar(),
    kfinans: () => acik().kfinans(),
    ilan: () => acik().ilan(),
    backup: (hedef) => acik().backup(hedef),
    kapat: () => undefined,
  };
  return {
    al: () => kasa,
    vekil,
    denetle(veri) {
      const ister = kasaGerekliMi(veri);
      if (ister && kasa === null) {
        kasa = kasaKur(veri, yollar, dikis, log);
        log(`kasa: ${kasa === null ? 'açılamadı' : kasa.durum}`);
      } else if (!ister && kasa !== null) {
        kasa.kapat();
        kasa = null;
        log('kasa: kapandı (kişisel/abonelik modülü yok)');
      }
    },
    kapat() {
      kasa?.kapat();
      kasa = null;
    },
  };
}

/** Kasa okunamıyorsa undefined (çağıran o turu atlar; kaynak "yok" sayılıp satırlar iptal edilmez). */
type FaturaAnligi = Required<VadeKasaKaynaklari> & {
  donemleriYaz(donemler: VadeBirlestirSonucu['yetkiliDonemler']): void;
};

/**
 * D8/D9 kisisel.ts:84: abonelik erişimi yalnız `abonelik.etkin === true` iken açıktır; bölüm YAML'dan
 * kaldırılınca ya da yapılandırma yokken de kapalıdır (okunmaz, yazılmaz, bildirilmez; fail-closed).
 */
export function abonelikKapaliMi(etkin: () => OfisYaml | null): boolean {
  return etkin()?.abonelik?.etkin !== true;
}

/** Abonelik RPC'sine verilen kasa: abonelik kapalıyken `kapali` görünür (RPC önce `abonelik_kapali` döner). */
export function abonelikKasasi(t: KasaTutucu, etkin: () => OfisYaml | null): Kasa {
  const v = t.vekil;
  return Object.create(v, {
    durum: { get: () => (abonelikKapaliMi(etkin) ? 'kapali' : v.durum), enumerable: true },
    abonelik: { value: () => { if (abonelikKapaliMi(etkin)) throw new KasaKilitli(); return v.abonelik(); } },
  }) as Kasa;
}

function faturaAnligi(t: KasaTutucu, etkin: () => OfisYaml | null): FaturaAnligi | undefined {
  const kasa = t.al();
  if (kasa?.durum !== 'acik' || abonelikKapaliMi(etkin)) return undefined;
  try {
    const depo = kasa.abonelik();
    const faturalar = depo.faturalar();
    const baglar = depo.baglar();
    return { faturalar: () => faturalar, baglar: () => baglar, donemleriYaz: depo.donemleriYaz };
  } catch {
    return undefined;
  }
}

/** `vade.liste` için: kasa kapalıyken boş liste (görüntü, iptal üretmez). */
export function vadeRpcKaynagi(t: KasaTutucu, etkin: () => OfisYaml | null): VadeKasaKaynaklari {
  return {
    faturalar: () => faturaAnligi(t, etkin)?.faturalar() ?? [],
    baglar: () => faturaAnligi(t, etkin)?.baglar() ?? [],
  };
}

/** Bildirim döngüsü için anlık kaynak; kasa yok/kilitliyse undefined. */
export function vadeKuyrukKaynagi(t: KasaTutucu, etkin: () => OfisYaml | null): () => FaturaAnligi | undefined {
  return () => faturaAnligi(t, etkin);
}

/**
 * Kasa kaynaklı her `bill_due` satırı (kişisel ve iş kurumu, D9 telegram.ts:116) gönderim anında kasadan
 * doğrulanır: abonelik etkin, fatura aktif ve ödenmemiş. Kasa açılmış ama kilitliyse hata (satır
 * ertelenir); kasa ya da abonelik yoksa false (satır iptal).
 */
export function ozelVadeIzniKur(t: KasaTutucu, etkin: () => OfisYaml | null): (kimlik: string) => boolean {
  return (kimlik) => {
    const kasa = t.al();
    if (kasa === null || abonelikKapaliMi(etkin)) return false;
    if (kasa.durum !== 'acik') throw new KasaKilitli();
    return kasa.abonelik().faturalar().some((f) => f.id === kimlik && f.active &&
      f.olayDurumu !== 'odendi' && f.olayDurumu !== 'iptal');
  };
}

export interface TelegramSirKaynagi {
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  ag: FetchSarmal;
}

/** Telegram hedefi (bot + sohbet); sır değişmedikçe aynı istemci. Sır yok/bozuksa null. */
export function telegramHedefKaynagi(k: TelegramSirKaynagi): () => Promise<TelegramHatirlatmaHedefi | null> {
  let onbellek: { anahtar: string; hedef: TelegramHatirlatmaHedefi } | null = null;
  return async () => {
    const t = k.etkin()?.telegram;
    if (t?.etkin !== true || !t.sir || !t.sohbetSir) return null;
    const [bot, sohbet] = (await Promise.all([k.sirOku(t.sir), k.sirOku(t.sohbetSir)])).map((s) => s?.trim());
    if (!bot || !BOT.test(bot) || !sohbet || !SOHBET.test(sohbet)) return null;
    const anahtar = `${bot}\n${sohbet}`;
    if (onbellek?.anahtar !== anahtar) {
      const istemci = new TelegramIstemci({ fetchSarmal: k.ag, botToken: bot, enFazla429Deneme: 0 });
      onbellek = { anahtar, hedef: { istemci, chatId: Number(sohbet), botKimligi: bot.split(':', 1)[0] ?? '' } };
    }
    return onbellek.hedef;
  };
}

/** PIN mesajı silme: geçici hatada bir kez yeniden dener; sonuç komut işleyiciye döner. */
async function mesajSil(istemci: TelegramIstemci, chatId: number, messageId: number, log: (s: string) => void): Promise<boolean> {
  for (let deneme = 0; deneme < 2; deneme++) {
    try {
      if (await istemci.deleteMessage({ chatId, messageId })) return true;
    } catch {
      // ikinci deneme
    }
  }
  log('telegram mesajı silinemedi');
  return false;
}

export interface HatirlatmaKurulumu {
  db: Db;
  yollar: Pick<OfisYollari, 'veri' | 'gelistirme'>;
  etkin: () => OfisYaml | null;
  kasa: KasaTutucu;
  kayitModu: KayitModu;
  yazici: OlayYazici;
  macKanali: MacKanali;
  telegram: TelegramSirKaynagi;
  log: (satir: string) => void;
  saat?: () => number;
  /** M13 gelen komutlar (`telegram.gelenKomutlar`); verilmezse döngü yalnız düğme yanıtı dinler. */
  komutlar?: UzaktanKomutKaynagi;
  /** K3 PIN oturumlu tam yetki; yalnız komutlar açıkken bağlanır. Verilmezse davranış aynı. */
  yetki?: TelegramYetki;
  /** Telegram askı anahtarı; kapalıyken yalnız Telegram'lı planlar Mac'e düşer (verilmezse açık). */
  telegramAcik?: boolean;
}

export interface HatirlatmaKatmani {
  servis: HatirlatmaServisi;
  mac: KanalHedefi;
  telegramSar(temel: KanalHedefi): KanalHedefi;
  /** Ortak 60 sn döngüsünde outbox çalışanından ÖNCE beklenir. */
  tik(d: Tik): Promise<void>;
  /** Gelen döngüsünü yapılandırmaya göre açar/kapatır. */
  gelenDenetle(): Promise<void>;
  /** Gelen döngüsünün son getUpdates sağlığı (politika kartı). */
  telegramDinleme(): ReturnType<TelegramDinlemeIzi['ozet']>;
  /**
   * Gelen dinleyiciyi durdurur (kilit bırakılır); duraklatma sürerken gelenDenetle yeniden açmaz.
   * Dönen işlev duraklatmayı kaldırıp gelenDenetle çağırır (iki kez çağrılması zararsız).
   */
  gelenDuraklat(): Promise<() => Promise<void>>;
  kapat(): Promise<void>;
}

/** Bağımlılıklar `bildirimKatmaniKur` içinden (aynı depo + politika) verilir. */
export function hatirlatmaKatmaniKur(k: HatirlatmaKurulumu, depo: OutboxDeposu, politika: OutboxPolitikasi): HatirlatmaKatmani {
  const hedef = telegramHedefKaynagi(k.telegram);
  // Düğme yanıtı yalnız açık tercih + üretim veri dizininde (v4 §27.0).
  const uretim = (): boolean => !k.yollar.gelistirme && !gelistirmeVeriDiziniMi(k.yollar.veri);
  const dugmeAcik = (): boolean => {
    const t = k.etkin()?.telegram;
    return t?.etkin === true && t.dugmeYaniti === true && uretim();
  };
  // M13 gelen komutlar: onaylı yapılandırmada açık tercih + üretim veri dizini (plan §21.4).
  const komutAcik = (): boolean => {
    const t = k.etkin()?.telegram;
    return k.komutlar !== undefined && t?.etkin === true && t.gelenKomutlar === true && uretim();
  };
  let dinleyici: { anahtar: string; istemci: unknown; d: TelegramGelenDinleyici } | null = null;
  let duraklatma = 0;
  // PIN oturumu ve izlenen görevler doğrulanmış bot–sohbet çiftine bağlıdır.
  let sonHedef: string | null = null;
  const dinlemeIzi = new TelegramDinlemeIzi();
  const servis = hatirlatmaServisiKur({
    db: k.db, kasaAl: () => k.kasa.al(), ayar: () => k.etkin()?.kisisel?.ilac, kayitModu: k.kayitModu,
    depo, politika, macKanali: k.macKanali, telegramHedefi: hedef, telegramDugmeliMi: dugmeAcik,
    uyanisBosalt: async () => dinleyici?.d.uyanisBosalt(), yazici: k.yazici,
    telegramAcik: () => k.telegramAcik !== false,
    ...(k.saat === undefined ? {} : { simdi: k.saat }),
  });

  async function gelenDurdur(): Promise<void> {
    const eski = dinleyici;
    dinleyici = null;
    k.yetki?.gondericiBagla(null);
    dinlemeIzi.kapandi();
    await eski?.d.durdur().catch(() => k.log('telegram gelen durdurulamadı'));
  }

  async function gelenDenetle(): Promise<void> {
    if (duraklatma > 0) return;
    const dugme = dugmeAcik() && k.etkin()?.kisisel?.ilac?.etkin === true;
    const komut = komutAcik();
    const yetki = komut ? k.yetki : undefined;
    const h = dugme || komut ? await hedef() : null;
    if (duraklatma > 0) return;
    const anahtar = h === null ? null
      : `${h.botKimligi}:${String(h.chatId)}:${dugme ? 1 : 0}${komut ? 1 : 0}${yetki === undefined ? 0 : 1}`;
    // Aynı bot kimliğinde token yenilenince istemci değişir: dinleyici yeni token'la kurulur.
    if (dinleyici !== null && dinleyici.anahtar === anahtar && dinleyici.istemci === h?.istemci) return;
    await gelenDurdur();
    if (h === null || anahtar === null || !(h.istemci instanceof TelegramIstemci)) return;
    const hedefKimligi = `${h.botKimligi}:${String(h.chatId)}`;
    if (sonHedef !== null && sonHedef !== hedefKimligi) {
      // Yeni dinleyici açılmadan: eski alıcının oturumu, jetonları ve görev bildirimleri düşer.
      k.yetki?.hedefDegisti();
      k.log('telegram hedefi değişti; PIN oturumu kapatıldı');
    }
    sonHedef = hedefKimligi;
    const sohbet = Number(h.chatId);
    const istemci = h.istemci;
    const komutIsleyici = komut && k.komutlar !== undefined ? new TelegramKomutIsleyici({
      izinliChatId: sohbet, izinliFromId: sohbet, durumMetni: k.komutlar.durumMetni, calistir: k.komutlar.calistir,
      yanitla: async (chatId, text, replyMarkup) => {
        await istemci.sendMessage({ chatId, text, ...(replyMarkup === undefined ? {} : { replyMarkup }) });
      },
      onReddedilen: (neden) => k.log(`telegram komut reddedildi: ${neden}`),
      ...(yetki === undefined ? {} : {
        yetkili: yetki.yetkili,
        mesajSil: (chatId: number, messageId: number) => mesajSil(istemci, chatId, messageId, k.log),
      }),
      ...(k.saat === undefined ? {} : { simdiFn: k.saat }),
    }) : undefined;
    const d = new TelegramGelenDinleyici({
      istemci, durumDeposu: telegramDurumDeposuKur(k.db, h.botKimligi), jetonCozucu: servis.jetonCozucu,
      onEylem: servis.onEylem, izinliChatId: sohbet, izinliFromId: sohbet, dugmeYaniti: dugme,
      ...(komutIsleyici === undefined ? {} : { komutIsleyici }),
      ...(yetki === undefined ? {} : { ekCallback: yetki.ekCallback }),
      veriDizini: k.yollar.veri, gelistirmeModu: k.yollar.gelistirme,
      onHata: () => k.log('telegram gelen: geçici hata'),
      onPoll: (sonuc, an) => { if (sonuc === 'basari') dinlemeIzi.basari(); else dinlemeIzi.hata(an); },
      ...(k.saat === undefined ? {} : { simdiFn: k.saat }),
    });
    try {
      const sonuc = await d.baslat();
      if (sonuc.baslatildi && duraklatma > 0) {
        await d.durdur().catch(() => k.log('telegram gelen durdurulamadı'));
      } else if (sonuc.baslatildi) {
        dinleyici = { anahtar, istemci, d };
        dinlemeIzi.acildi();
        yetki?.gondericiBagla({
          gonder: async (text, replyMarkup) =>
            (await istemci.sendMessage({ chatId: sohbet, text, ...(replyMarkup === undefined ? {} : { replyMarkup }) })).message_id,
          dugmeKaldir: async (messageId) => { await istemci.editMessageReplyMarkup({ chatId: sohbet, messageId }); },
          hedef: hedefKimligi,
        });
        k.log(`telegram gelen: açık (${[dugme ? 'hatırlatma düğmeleri' : '', komut ? 'komutlar' : ''].filter(Boolean).join(' + ')})`);
      } else {
        k.log(`telegram gelen: başlatılmadı (${sonuc.neden})`);
      }
    } catch {
      k.log('telegram gelen: başlatılamadı (kilit/durum)');
    }
  }

  async function gelenDuraklat(): Promise<() => Promise<void>> {
    duraklatma++;
    await gelenDurdur();
    let bitti = false;
    return async () => {
      if (bitti) return;
      bitti = true;
      duraklatma--;
      await gelenDenetle();
    };
  }

  const macVadeBirak = macVadeSonucuBagla(k.macKanali, depo, k.yazici, k.saat ?? Date.now);
  return {
    servis,
    mac: macVadeHedefi(k.macKanali, servis.macHedefi, ozelVadeIzniKur(k.kasa, k.etkin), k.saat ?? Date.now),
    telegramSar: (temel) => servis.telegramKanaliKur(temel),
    tik: (d) => servis.tik(d),
    gelenDenetle,
    telegramDinleme: () => dinlemeIzi.ozet(),
    gelenDuraklat,
    async kapat() {
      await gelenDurdur();
      macVadeBirak();
      servis.kapat();
    },
  };
}

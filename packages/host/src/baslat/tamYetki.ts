// Tam yetki kompozisyonu (Kullanıcının 23 Kas 2026 kararı): K3 Telegram PIN oturumu + K2 Bağlantılar
// ekranı. Oturum ve yetki bildirim katmanından önce kurulur (gelen dinleyici yetkiyi alır); servisler
// orkestradan sonra `bagla` ile bağlanır. Bağlantılar RPC'leri yalnız `ui` rolü, kayıt modunda kapalı.
import type { OfisYaml } from '@ofis/contracts';
import { FetchSarmal } from '../ag/fetchSarmal.js';
import { baglantiMetotlariKaydet } from '../baglanti/rpc.js';
import { baglantiServisiKur, type BaglantiServisi } from '../baglanti/servis.js';
import type { MacKanali } from '../bildirim/macKanali.js';
import { KeychainSirYazici } from '../baglanti/sirYazici.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { telegramDurumDeposuKur } from '../kisisel/hatirlatma/depolar.js';
import { ShowcaseKeychain } from '../showcase/anahtar.js';
import type { OlayYazici } from '../olayYazici.js';
import { TelegramOturumu } from '../telegram/oturum.js';
import { telegramAcikMi } from '../telegram/anahtar.js';
import { pinOzetiUret } from '../telegram/pin.js';
import { PinKilitBildirimi } from '../telegram/pinKilitBildirimi.js';
import type { OfisYollari } from '../yollar.js';
import type { HatirlatmaKatmani } from './kisisel.js';
import { telegramYetkiKur, type TelegramYetki } from './telegramYetki.js';
import type { ServisDikisleri } from './tipler.js';

type SirOku = (ad: string) => string | null | Promise<string | null>;

export interface TelegramTamYetki {
  oturum: TelegramOturumu;
  yetki: TelegramYetki;
  /** PIN kilidinin Mac bildirimi; bildirim tikinde de denetlenir. */
  pinKilidi: PinKilitBildirimi;
}

/** PIN oturumu ve yetkili komut katmanı (gelen dinleyiciye verilir; servisler sonra bağlanır). */
export function telegramTamYetkiKur(k: {
  db: Db;
  mac: Pick<MacKanali, 'gonder'>;
  yazici: OlayYazici;
  kayitModu: KayitModu;
  etkin: () => OfisYaml | null;
  sirOku: SirOku;
  log: (satir: string) => void;
  saat?: () => number;
}): TelegramTamYetki {
  const saat = k.saat === undefined ? {} : { saat: k.saat };
  const oturum: TelegramOturumu = new TelegramOturumu({
    db: k.db, pinOzetiOku: () => k.sirOku('ofis.telegram.pin'), kilitlendi: () => pinKilidi.denetle(), ...saat,
  });
  const pinKilidi = new PinKilitBildirimi({ db: k.db, durum: () => oturum.durum(), mac: k.mac, log: k.log });
  const yetki = telegramYetkiKur({ db: k.db, yazici: k.yazici, etkin: k.etkin, kayitModu: k.kayitModu, log: k.log, oturum, ...saat });
  return { oturum, yetki, pinKilidi };
}

export interface BaglantilarKurulumu {
  sunucu: IpcSunucusu;
  db: Db;
  yollar: OfisYollari;
  dikis: ServisDikisleri;
  kayitModu: KayitModu;
  etkin: () => OfisYaml | null;
  sirOku: SirOku;
  /** Telegram hedefli ağ (bildirim katmanıyla aynı). */
  ag: FetchSarmal;
  hatirlatma: HatirlatmaKatmani;
  oturum: TelegramOturumu;
  /** Sır değişti: gelen döngüsü yeniden değerlendirilir. */
  degisti: () => void;
  log: (satir: string) => void;
  saat?: () => number;
}

/** Bağlantılar servisi + 8 RPC; kayıt modu açılınca süren eşleme iptal edilir. Durdurucu döner. */
export function baglantilarKur(k: BaglantilarKurulumu): { servis: BaglantiServisi; kapat: () => Promise<void> } {
  const ortak = {
    ...(k.dikis.fetchFn === undefined ? {} : { fetchFn: k.dikis.fetchFn }),
    ...(k.dikis.cozumleFn === undefined ? {} : { cozumleFn: k.dikis.cozumleFn }),
  };
  const showcaseAnahtarlari = k.dikis.showcaseAnahtarlari ?? new ShowcaseKeychain(k.yollar.gelistirme);
  const servis = baglantiServisiKur({
    showcaseAnahtarOku: (ad) => showcaseAnahtarlari.oku(ad), showcaseGelistirme: k.yollar.gelistirme,
    etkin: k.etkin, sirOku: k.sirOku, ag: k.ag, veriDizini: k.yollar.veri,
    sirYazici: k.dikis.sirYazici ?? new KeychainSirYazici({ gelistirme: k.yollar.gelistirme }),
    coolifySarmalKur: (panel) => new FetchSarmal({ ...ortak, coolifyPanelleri: [panel], varsayilanTelegram: false }),
    durumDeposu: (bot) => telegramDurumDeposuKur(k.db, bot),
    dinleyiciDuraklat: () => k.hatirlatma.gelenDuraklat(),
    degisti: k.degisti,
    telegramDinleme: () => k.hatirlatma.telegramDinleme(),
    oturumDurumu: () => k.oturum.durum(),
    pinOzetle: (pin) => pinOzetiUret(pin),
    pinDegisti: () => k.oturum.sifirla(),
    kayitModuAcik: () => k.kayitModu.acik,
    telegramAcik: () => telegramAcikMi(k.dikis),
    log: k.log,
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  baglantiMetotlariKaydet(k.sunucu, servis, () => k.kayitModu.acik);
  // Kayıt modunda iptal RPC'si de kapalı: süren eşlemeyi host kendisi kapatır.
  const birak = k.kayitModu.degisince(() => {
    if (k.kayitModu.acik) void servis.kapat().catch(() => k.log('bağlantı eşlemesi kapatılamadı'));
  });
  return {
    servis,
    kapat: async () => {
      birak();
      await servis.kapat();
    },
  };
}

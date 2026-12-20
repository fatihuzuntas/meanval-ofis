// Telegram PIN oturumlu tam yetkinin kompozisyonu (K3). Bildirim katmanı orkestradan önce kurulduğu
// için servisler `bagla` ile geç bağlanır (kalıp: uzaktanKomut.ts); bağlanmadan gelen yetkili komut
// "Ofis henüz hazır değil." alır. Gönderici gelen dinleyici açıkken kisisel.ts tarafından bağlanır.
import type { OfisYaml } from '@ofis/contracts';
import type { CalistirServisi } from '../calistir/servis.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { KalkanServisi } from '../kalkan/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import type { SimdiServisi } from '../simdi/servis.js';
import { durumMetniOlustur, genisDurumMetni } from '../telegram/durumSablonu.js';
import type { EkCallback } from '../telegram/gelenTipler.js';
import { OnayJetonDeposu } from '../telegram/onayJetonu.js';
import { OnayKoprusu, type CoolifyKartlari, type TelegramGonderici } from '../telegram/onayKoprusu.js';
import { yetkiliKomutlarKur, type OturumKapisi, type YetkiliKomutlar } from '../telegram/yetkili.js';

export type { TelegramGonderici };

export interface TelegramYetkiKurulumu {
  db: Db;
  yazici: Pick<OlayYazici, 'yaz' | 'abone' | 'sonOlayId'>;
  etkin: () => OfisYaml | null;
  kayitModu: Pick<KayitModu, 'acik' | 'takmaAdlar' | 'opakAd'>;
  log: (satir: string) => void;
  saat?: () => number;
  /** PIN oturumu (bağlanmadan da hedef değişiminde kapatılabilsin). */
  oturum?: Pick<OturumKapisi, 'cikis'>;
}

export interface TelegramYetkiBagi {
  oturum: OturumKapisi;
  gm: Pick<GmRouter, 'planla' | 'onayla'>;
  calistir: Pick<CalistirServisi, 'profiller' | 'baslat' | 'uzaktanHazirlik' | 'uzaktanIstekler'>;
  kalkan: Pick<KalkanServisi, 'onayCoz'>;
  simdi: Pick<SimdiServisi, 'durum'>;
  coolify?: CoolifyKartlari;
}

export interface TelegramYetki {
  bagla(b: TelegramYetkiBagi): void;
  /** Olay aboneliğini bırakır, jetonları temizler. */
  kapat(): void;
  /** Komut işleyiciye (TelegramKomutIsleyici.yetkili) verilir. */
  readonly yetkili: YetkiliKomutlar;
  /** Gelen dinleyiciye (TelegramGelenDinleyici.ekCallback) verilir. */
  readonly ekCallback: EkCallback;
  /** Bot ya da sohbet değişti: oturum kapanır, jetonlar ve görev bildirimleri düşer. */
  hedefDegisti(): void;
  /** Dinleyici açılınca izinli sohbete gönderici, kapanınca null. */
  gondericiBagla(g: TelegramGonderici | null): void;
  /** Olay kuyruğu boşalana kadar bekler (test/kapanış). */
  bosalt(): Promise<void>;
  /** Bildirim tikinde: gönderilemeyen görev bitişlerini yeniden dener (reddetmez). */
  bitisTiki(): Promise<void>;
}

export function telegramYetkiKur(k: TelegramYetkiKurulumu): TelegramYetki {
  let bag: TelegramYetkiBagi | null = null;
  const saat = k.saat ?? Date.now;
  const kayitModuAcik = (): boolean => k.kayitModu.acik;
  const jetonlar = new OnayJetonDeposu({ saat });
  const kopru = new OnayKoprusu({ db: k.db, yazici: k.yazici, jetonlar, bag: () => bag, kayitModuAcik, log: k.log });

  // Kayıt modunda eski sayısal şablon (ad/kimlik taşımaz); değilse genişletilmiş metin.
  const durumMetni = (): string => {
    if (bag === null) return 'Ofis durumu henüz hazır değil.';
    const d = bag.simdi.durum();
    if (kayitModuAcik()) return durumMetniOlustur(d);
    const o = bag.oturum.durum();
    return genisDurumMetni(d, { oturumBitis: o.durum === 'acik' ? o.bitis : null, bekleyen: kopru.bekleyenSayilari() });
  };

  const yetkili = yetkiliKomutlarKur({
    bag: () => bag, etkin: k.etkin, kayitModuAcik, kartlar: kopru, durumMetni, log: k.log, saat,
    olayYaz: (o) => k.yazici.yaz(o),
  });

  return {
    bagla(b) {
      bag = b;
    },
    kapat() {
      kopru.kapat();
    },
    yetkili,
    ekCallback: (cb, b) => kopru.karar(cb, b.uyanisBosaltmasi),
    hedefDegisti() {
      k.oturum?.cikis();
      bag?.oturum.cikis();
      kopru.hedefDegisti();
    },
    gondericiBagla(g) {
      kopru.gondericiBagla(g);
    },
    bosalt: () => kopru.bosalt(),
    bitisTiki: () => kopru.bitisleriTeslimEt(),
  };
}

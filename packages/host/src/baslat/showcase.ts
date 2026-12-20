// Ağ + Showcase + Finans (plan §20.5, v4 §27.0): tek FetchSarmal, Showcase istemcisi ve finans
// servisi. Okuma token'ı yoksa istemci kurulmaz: finans `erisim_yok`, arka planda ağ çağrısı yok.
import type { OfisYaml } from '@ofis/contracts';
import { FetchSarmal } from '../ag/fetchSarmal.js';
import type { Db } from '../db.js';
import { FinansIstemcisi } from '../finans/istemci.js';
import type { OlayYazici } from '../olayYazici.js';
import { SHOWCASE_OKUMA_ANAHTARI, ShowcaseKeychain, type ShowcaseAnahtarSaglayici } from '../showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../showcase/defterYazma.js';
import { ShowcaseIstemcisi } from '../showcase/istemci.js';
import { telegramAcikMi } from '../telegram/anahtar.js';
import { iptalliAg, IzlenenFinans, SurenIsler } from './izlenen.js';
import { musteriKur, type MusteriKatmani } from './musteri.js';
import type { MusteriKayitSunucusu } from '../musteri/rpc.js';
import type { ServisDikisleri } from './tipler.js';

/**
 * Yapılandırmadaki hedeflerle tek ağ çıkışı; bozuk hedef sarmalı düşürmez, yalnız o hedef eklenmez.
 * Telegram askıdayken api.telegram.org izin listesine girmez.
 */
export function agKur(veri: OfisYaml | null, d: ServisDikisleri): FetchSarmal {
  const ortak = {
    varsayilanTelegram: telegramAcikMi(d),
    ...(d.fetchFn === undefined ? {} : { fetchFn: d.fetchFn }),
    ...(d.cozumleFn === undefined ? {} : { cozumleFn: d.cozumleFn }),
  };
  const coolify = (veri?.ortamlar?.coolify ?? []).map((c) => ({ id: c.id, url: c.url }));
  const showcaseUrl = veri?.crm?.url;
  for (const aday of [
    { showcaseUrl, coolifyPanelleri: coolify },
    { coolifyPanelleri: coolify },
    {},
  ]) {
    try {
      return new FetchSarmal({
        ...ortak,
        ...(aday.showcaseUrl === undefined ? {} : { showcaseUrl: aday.showcaseUrl }),
        ...(aday.coolifyPanelleri === undefined ? {} : { coolifyPanelleri: aday.coolifyPanelleri }),
      });
    } catch {
      // bir sonraki, daha dar aday
    }
  }
  return new FetchSarmal(ortak);
}

type DinamikAg = FetchSarmal & { yenilenince?: (dinleyici: () => void) => void };

/**
 * Yapılandırma değişince yeniden kurulan ağ çıkışı. Tüketiciler (Showcase, Telegram, ÇALIŞTIR) aynı
 * nesneyi tutar; çağrılar o anki onaylı hedef listesine gider (ilk kurulum maskesi onayla kalkar).
 */
export function dinamikAg(kur: () => FetchSarmal): { ag: DinamikAg; yenile(): void } {
  let guncel = kur();
  const dinleyiciler = new Set<() => void>();
  const ag: DinamikAg = new Proxy(guncel, {
    get(_hedef, ad) {
      if (ad === 'yenilenince') return (dinleyici: () => void) => { dinleyiciler.add(dinleyici); };
      const deger: unknown = Reflect.get(guncel, ad);
      return typeof deger === 'function' ? (deger as (...a: unknown[]) => unknown).bind(guncel) : deger;
    },
  });
  return {
    ag,
    yenile() {
      guncel = kur();
      for (const dinleyici of dinleyiciler) dinleyici();
    },
  };
}

export interface ShowcaseKatmani {
  crm: ShowcaseIstemcisi;
  /** Kapanışta süren yenilemeyi bekler (`kapat`). */
  finans: IzlenenFinans;
  /** Hedef ve okuma token'ı hazır mı (arka plan yenilemesi yalnız o zaman kurulur). */
  finansErisimHazir(): Promise<boolean>;
  /** Müşteri yansıması (tam kesit, `ofis.showcase.defter`); kapanışta `musteri.servis.kapat`. */
  musteri: MusteriKatmani;
  /** Defter yazımı (`ofis.showcase.defterYazma`); yalnız onaylı Onay kutusu kartı kullanır, iptal edilmez. */
  defter: DefterYazmaIstemcisi;
  /** Finans ve müşteri arka planını erişim varsa açar (yapılandırma/anahtar değişiminde yeniden çağrılır). */
  arkaPlanDenetle(log: (satir: string) => void): Promise<void>;
}

export interface ShowcaseKurulumu {
  db: Db;
  ag: DinamikAg;
  etkin: () => OfisYaml | null;
  yazici: OlayYazici;
  gelistirme: boolean;
  dikis: ServisDikisleri;
  /** Verilirse `musteri.*` RPC'leri kaydedilir. */
  sunucu?: MusteriKayitSunucusu;
}

export function showcaseKur(k: ShowcaseKurulumu): ShowcaseKatmani {
  const anahtarlar: ShowcaseAnahtarSaglayici = k.dikis.showcaseAnahtarlari ?? new ShowcaseKeychain(k.gelistirme);
  const crm = new ShowcaseIstemcisi({ ag: k.ag, anahtarlar });
  // Hedef yoksa istemci token okumaz, ağa çıkmaz (`erisim_yok`); boş ofis sıfır iş.
  // Kapanış iptali finans ağ çağrısına bağlanır (CRM yazımı kullanıcı eylemidir, iptal edilmez).
  const suren = new SurenIsler();
  const istemci = new FinansIstemcisi({
    fetchSarmal: iptalliAg(k.ag, suren.sinyal),
    // Keychain okuma hatası finans için "anahtar yok" sayılır (erişim yok, ağ yok).
    okumaTokeniAl: async () => {
      try {
        return await anahtarlar.oku(SHOWCASE_OKUMA_ANAHTARI);
      } catch {
        return null;
      }
    },
    ...(k.dikis.saat === undefined ? {} : { saat: k.dikis.saat }),
  });
  const yenilemeDk = k.etkin()?.finans?.yenilemeDk;
  const finans = new IzlenenFinans({
    db: k.db, istemci, yayinci: k.yazici,
    ...(yenilemeDk === undefined ? {} : { yenilemeDk }),
    ...(k.dikis.saat === undefined ? {} : { saat: k.dikis.saat }),
  }, suren);
  const musteri = musteriKur({
    db: k.db, ag: k.ag, anahtarlar, yazici: k.yazici,
    ...(k.sunucu === undefined ? {} : { sunucu: k.sunucu }), ...(k.dikis.saat === undefined ? {} : { saat: k.dikis.saat }),
  });
  let hedef = k.etkin()?.crm?.url;
  k.ag.yenilenince?.(() => {
    const ayar = k.etkin();
    // Hedef değişti/kalktı: süren isteğin sonucu yazılmaz, eski hedefin anlığı `eski` olur.
    if (ayar?.crm?.url !== hedef) {
      hedef = ayar?.crm?.url;
      finans.hedefDegisti();
      musteri.servis.hedefDegisti();
    }
    if (hedef === undefined) {
      finans.durdur();
      musteri.servis.durdur();
    }
    finans.araligiAyarla(ayar?.finans?.yenilemeDk);
  });
  return {
    crm, finans, finansErisimHazir: () => istemci.erisimHazirMi(), musteri, defter: new DefterYazmaIstemcisi({ ag: k.ag, anahtarlar }),
    async arkaPlanDenetle(log) {
      if (!finans.calisiyor && await istemci.erisimHazirMi().catch(() => false)) {
        void finans.baslat().catch(() => log('finans yenilemesi başarısız'));
        log('finans zamanlayıcısı: açık');
      }
      if (await musteri.denetle()) log('müşteri yansıması zamanlayıcısı: açık');
    },
  };
}

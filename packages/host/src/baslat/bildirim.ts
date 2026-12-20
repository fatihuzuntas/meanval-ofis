// Bildirim katmanı (v4 §27.0-§27.2): kalıcı outbox + politika + Telegram/Mac kanalları + günlük özet +
// vade üreticisi + ilaç hatırlatması tek 60 sn döngüsünde. Telegram `etkin: false` iken politika
// yoktur: satır açılmaz, ağ yok. Mac vade ve etkin kişisel hatırlatma konularını taşır.
import { createHash } from 'node:crypto';
import type { OfisYaml } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { VadeKasaKaynaklari } from '../finans/kayit.js';
import type { FinansServisi } from '../finans/zamanlayici.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { OlayYazici } from '../olayYazici.js';
import { OutboxCalisani, type KanalHedefi } from '../outbox/calisan.js';
import { OutboxDeposu, type OutboxKanali } from '../outbox/depo.js';
import { OutboxPolitikasi, type PolitikaKaynagi } from '../outbox/politika.js';
import { outboxMetotlariKaydet } from '../outbox/rpc.js';
import { telegramKanaliOlustur } from '../outbox/telegram.js';
import { ozetKaynagiOlustur } from '../ozet/anlik.js';
import { gunlukOzetKuyrugaAl } from '../ozet/kuyruk.js';
import { vadeleriKuyrugaAl } from '../vade/kuyruk.js';
import { MAC_VADE_KONULARI } from '../vade/macHedefi.js';
import { zamanlayiciBaslat, type Tik } from '../zamanlayici/tik.js';

/**
 * Üretim politika kaynağı (v4 §27.0): kabul, yalnız ilgili kanalın bildirim alanlarının özetine bağlıdır
 * (telegram → alıcı sırları + `olaylar`, mac → `kisisel.ilac` ya da notlar açıklığı). ofis.yaml'ın başka yerinde (pano, kurum
 * eşleme, intake proje kaydı) ya da `telegram` bloğunun bildirimle ilgisiz alanlarında (`uzaktanCalistir`,
 * `gelenKomutlar`, `gunlukOzet`, ...) yapılan onaylı düzenleme kabulü düşürmez (kusur 10). Onaysız yapılandırmada politika yok.
 */
export function uretimPolitikaKaynagi(etkin: () => OfisYaml | null, onayli: () => boolean): PolitikaKaynagi {
  return (kanal) => {
    const veri = etkin();
    if (veri === null || !onayli()) return null;
    if (kanal === 'telegram') {
      const t = veri.telegram;
      if (t?.etkin !== true || !t.sir || !t.sohbetSir) return null;
      const bildirimAlanlari = { etkin: t.etkin, sir: t.sir, sohbetSir: t.sohbetSir, olaylar: t.olaylar ?? [] };
      // Geçiş: tüm blok özetiyle yazılmış eski kabul, blok değişmedikçe geçerli kalır.
      return { configHash: blokOzeti(kanal, bildirimAlanlari), olaylar: t.olaylar ?? [], uyumluHashler: [blokOzeti(kanal, t)] };
    }
    const ilac = veri.kisisel?.ilac;
    const eskiBlok = ilac?.etkin === true ? ilac : veri.kisisel?.notlar?.etkin === true ? { notlar: { etkin: true } } : null;
    const eskiHash = eskiBlok === null ? null : blokOzeti(kanal, eskiBlok);
    const hatirlatma = eskiBlok === null ? [] : ['kisisel_hatirlatma'] as const;
    return {
      configHash: blokOzeti(kanal, { hatirlatma: eskiHash, vade: MAC_VADE_KONULARI }),
      olaylar: [...MAC_VADE_KONULARI, ...hatirlatma],
      ...(eskiHash === null ? {} : { uyumluHashler: [eskiHash], uyumluOlaylar: hatirlatma }),
    };
  };
}

function blokOzeti(kanal: OutboxKanali, blok: unknown): string {
  return createHash('sha256').update(JSON.stringify([kanal, kararliJson(blok)])).digest('hex');
}

/** Anahtar sırasından bağımsız JSON (YAML'da alan sırası değişince özet değişmesin). */
function kararliJson(deger: unknown): unknown {
  if (Array.isArray(deger)) return deger.map(kararliJson);
  if (typeof deger !== 'object' || deger === null) return deger;
  return Object.fromEntries(Object.entries(deger).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([a, d]) => [a, kararliJson(d)]));
}

/** Kişisel katmanın bildirim döngüsüne taktığı parçalar (baslat/kisisel.ts). */
export interface KisiselKanallar {
  mac: KanalHedefi;
  telegramSar(temel: KanalHedefi): KanalHedefi;
  tik(d: Tik): Promise<void>;
}

export interface BildirimKurulumu {
  db: Db;
  sunucu: IpcSunucusu;
  yazici: OlayYazici;
  kayitModu: KayitModu;
  ag: FetchSarmal;
  etkin: () => OfisYaml | null;
  /** Onaylı yapılandırma özeti; null → onaysız (politika yok). */
  configOzeti: () => string | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  finansServisi: FinansServisi;
  /** Kasa `bill` kaynağı (her turda yeniden okunur; kilitliyse undefined). */
  kasaKaynak?: () => VadeKasaKaynaklari | undefined;
  /** Kişisel `bill_due` doğrulaması (gönderim anında). */
  ozelVadeIzinli?: (kimlik: string) => boolean;
  /** Kişisel takvim/yapılacaklar özet blokları (kayıt modu dışı; geç bağlanır). */
  kisiselOzetBloklari?: (gun: string) => readonly string[];
  /** Kişisel kanallar; aynı depo + politika ile kurulur. */
  kisiselKur?: (depo: OutboxDeposu, politika: OutboxPolitikasi) => KisiselKanallar;
  /** Outbox'sız yerel denetimler (PIN kilidi Mac bildirimi); her turda bir kez. */
  ekTik?: (simdi: number) => void;
  saat?: () => number;
  log: (satir: string) => void;
}

export interface BildirimKatmani {
  depo: OutboxDeposu;
  politika: OutboxPolitikasi;
  /** Bekleyen (gönderilecek) outbox satırı sayısı; boşta kapanma koşulu için. */
  bekleyenSayisi(): number;
  /** Zamanlayıcı tikini başlatır; durdurucu döndürür. */
  baslat(): () => Promise<void>;
  /** Döngüyü hemen bir kez çalıştırır (zamanlayıcıyla sıralı); test ve elle tetik için. */
  tikle(): Promise<void>;
}

export function bildirimKatmaniKur(k: BildirimKurulumu): BildirimKatmani {
  const saat = k.saat ?? Date.now;
  const depo = new OutboxDeposu(k.db);
  const politika = new OutboxPolitikasi(k.db, uretimPolitikaKaynagi(k.etkin, () => k.configOzeti() !== null));
  const telegram = telegramKanaliOlustur({
    fetchSarmal: k.ag, etkin: k.etkin, sirOku: k.sirOku, kayitModu: k.kayitModu,
    ozet: ozetKaynagiOlustur({
      db: k.db, etkin: k.etkin,
      // D8: kasa abonelikleri de günlük özetin `Vade` sayacına girer; kişisel bloklar MK katmanından.
      vadeKasa: () => {
        try {
          const kaynak = k.kasaKaynak?.();
          return kaynak === undefined ? {} : { faturalar: kaynak.faturalar(), ...(kaynak.baglar ? { baglar: kaynak.baglar() } : {}) };
        } catch {
          return {};
        }
      },
      ...(k.kisiselOzetBloklari === undefined ? {} : { kisiselBloklar: k.kisiselOzetBloklari }),
    }),
    ...(k.ozelVadeIzinli === undefined ? {} : { ozelVadeIzinli: k.ozelVadeIzinli }),
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  const kisisel = k.kisiselKur?.(depo, politika);
  const calisan = new OutboxCalisani({
    depo, politika, kayitModu: k.kayitModu, yazici: k.yazici,
    kanallar: kisisel === undefined ? { telegram } : { telegram: kisisel.telegramSar(telegram), mac: kisisel.mac },
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  outboxMetotlariKaydet(k.sunucu, depo, k.saat, k.yazici);
  const vadeTemel = {
    depo, politika, yazici: k.yazici, finansServisi: k.finansServisi,
    vadePencereGun: () => k.etkin()?.vade?.pencereGun,
  };
  const dongu = async (d: Tik): Promise<void> => {
    // Hatırlatma örnekleri ve uyanış boşaltması outbox teslimden önce (tek geçiş, v4 §27.1).
    await kisisel?.tik(d).catch(() => k.log('hatırlatma tiki başarısız'));
    try {
      k.ekTik?.(d.simdi);
    } catch {
      k.log('ek bildirim tiki başarısız');
    }
    gunlukOzetKuyrugaAl(depo, politika, k.yazici, d.simdi, k.etkin()?.telegram?.gunlukOzet);
    // Kasa her turda bir kez okunur; kilitliyse `bill` kaynağı bu tur yok sayılır (satır iptal edilmez).
    const kasaKaynak = k.kasaKaynak?.();
    vadeleriKuyrugaAl({ ...vadeTemel, ...(kasaKaynak === undefined ? {} : { kasaKaynak }) }, d.simdi);
    await calisan.tik();
  };
  let sira: Promise<void> = Promise.resolve();
  const sirali = (d: Tik): Promise<void> => {
    const tur = sira.then(() => dongu(d));
    sira = tur.catch(() => undefined);
    return tur;
  };
  return {
    depo,
    politika,
    bekleyenSayisi: () =>
      k.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notification_outbox WHERE status = 'bekliyor'")?.n ?? 0,
    baslat: () => zamanlayiciBaslat({ saat, tik: sirali, hata: () => k.log('bildirim döngüsü tik hatası') }),
    tikle: () => sirali({ simdi: saat(), acilis: false, uykudanDondu: false }),
  };
}

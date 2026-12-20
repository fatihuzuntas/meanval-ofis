// M5 kompozisyonu (plan §19, §24.1): Şu An (`simdi.durum`) + ortamlar (`ortam.yenile`, Coolify +
// hijyen). Boş ofis sıfır iş: arka plan tiki yalnız etkin çalışma (koşu/uygulama) ya da onaylı
// Coolify paneli varken `ps`/ağ çalıştırır; yapılandırma yokken hiçbir süreç ve ağ çağrısı yoktur.
import type { OfisYaml } from '@ofis/contracts';
import { FetchSarmal } from '../ag/fetchSarmal.js';
import type { BakimServisi } from '../bakim/servis.js';
import type { OpakTur } from '../cikis/opakAd.js';
import type { Db } from '../db.js';
import type { FaturaServisi } from '../fatura/servis.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { OlayYazici } from '../olayYazici.js';
import { coolifyYazmaMetotlariKaydet, ortamlarMetotlariKaydet } from '../ortamlar/coolify/rpc.js';
import type { M5BildirimBaglami } from '../ortamlar/coolify/saglik.js';
import { ortamlarServisiKur, type OrtamlarServisi } from '../ortamlar/coolify/servis.js';
import { CoolifyYazmaServisi } from '../ortamlar/coolify/yazma.js';
import { SimdiIsBildirimleri } from '../simdi/bildirim.js';
import { simdiMetotlariKaydet } from '../simdi/rpc.js';
import { simdiServisiKur, type SimdiServisi } from '../simdi/servis.js';
import { projeKoku } from '../yasam/git.js';
import { bakimKur, type BakimKatmani } from './bakim.js';
import { ekIsKur } from './ekis.js';
import { eksikKur } from './eksik.js';
import { faturaKur, type FaturaKatmani } from './fatura.js';
import { fiyatKur, type FiyatKatmani } from './fiyat.js';
import { KESIF_ILK_TARAMA_MS, kesifKur, type KesifKatmani, type KesifKurulumu } from './kesif.js';
import { netlestirmeKur, type NetlestirmeKatmani } from './netlestirme.js';
import { oneriKur, type OneriDisBaglari, type OneriKatmani } from './oneri.js';
import type { ServisDikisleri } from './tipler.js';

/** Arka plan tikinin denetim aralığı; ps/port/Coolify kendi aralık ve geri çekilmesini uygular. */
export const SIMDI_TIK_MS = 5_000;

export interface M5Kurulumu {
  db: Db;
  sunucu: IpcSunucusu;
  yazici: OlayYazici;
  etkin: () => OfisYaml | null;
  kosularDizini: string;
  ofisYamlYolu: string;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  bildirim?: M5BildirimBaglami;
  dikis: ServisDikisleri;
  /** Showcase finans görünümü (keşif kaynağı; ağsız son anlık). */
  finansGorunumu?: KesifKurulumu['finansGorunumu'];
  /** Verilirse Onay kutusu (`oneri.*`, `musteri.bag*`) ve Coolify envanteri kurulur. */
  oneri?: OneriDisBaglari;
}

export interface M5Katmani {
  simdi: SimdiServisi;
  ortamlar: OrtamlarServisi;
  /** M13 Coolify yazma kartları; PIN oturumlu Telegram yalnız açık kartın kararını verir. */
  coolifyYazma: CoolifyYazmaServisi;
  /** Keşif: alan adı sicili ve DNS gözlemi (`kesif.*`). */
  kesif: KesifKatmani;
  /** Onay kutusu ve müşteri bağları; `oneri` dış bağları verilmediyse yok. */
  oneri: OneriKatmani | null;
  /** Bakım ve fatura servisleri (oneri yoksa null; finans çalışanı bağlar). */
  bakim: () => BakimServisi | null;
  fatura: () => FaturaServisi | null;
  /** Netleştirme masası; `oneri` dış bağları verilmediyse yok. */
  netlestirme: NetlestirmeKatmani | null;
  /** Onaylı Coolify paneli adresi (kalkan "Panelde aç"); bulunamazsa undefined. */
  panelUrl(hedef: string, projeId: string | null): string | undefined;
  /**
   * Arka plan tiki: `gerekli()` doğruysa tam tik (ps/Coolify); değilse yalnız bekleyen iş bildirimi
   * (görev bitti/onay) varsa süreçsiz bildirim tiki. Keşif tikini de kurar. Durdurucu döndürür.
   */
  tikBaslat(gerekli: () => boolean): () => Promise<void>;
}

/**
 * İşlenmemiş `gorev.bitti`/`onay.bekliyor` olayı ya da açık onay var mı (D7 index.ts:283): son
 * koşu biter bitmez tam tik kapanabilir; bitiş bildirimi yine de kuyruğa girmelidir. Yalnız SQL.
 */
export function isBildirimiBekliyor(db: Db): boolean {
  return db.get(`SELECT 1 AS var WHERE EXISTS (SELECT 1 FROM event WHERE type IN ('gorev.bitti', 'onay.bekliyor') AND id >
      COALESCE((SELECT observed_at FROM env_snapshot WHERE kind = 'm5_bildirim' AND target = 'is_imleci'), 0))
    OR EXISTS (SELECT 1 FROM approval WHERE status = 'bekliyor')`) !== undefined;
}

export function m5Kur(k: M5Kurulumu): M5Katmani {
  const saat = k.dikis.saat === undefined ? {} : { saat: k.dikis.saat };
  const projeYolu = (_id: string, yol: string) => projeKoku(yol, k.ofisYamlYolu);
  const ortak = {
    ...(k.dikis.fetchFn === undefined ? {} : { fetchFn: k.dikis.fetchFn }),
    ...(k.dikis.cozumleFn === undefined ? {} : { cozumleFn: k.dikis.cozumleFn }),
  };
  const ortamlar = ortamlarServisiKur({
    db: k.db, etkin: k.etkin, sirOku: k.sirOku, ...saat,
    hijyen: { projeYolu },
    fetchSarmalKur: (panel) => new FetchSarmal({ ...ortak, coolifyPanelleri: [panel], varsayilanTelegram: false }),
    ...(k.bildirim === undefined ? {} : { bildirim: k.bildirim }),
  });
  const kayitModu = {
    acik: () => k.sunucu.kayitModu.acik, etkin: k.etkin,
    opakAd: (tur: OpakTur, gercek: string) => k.sunucu.kayitModu.opakAd(tur, gercek),
  };
  ortamlarMetotlariKaydet(k.sunucu, ortamlar, kayitModu);
  // M13: deploy/restart yalnız masaüstü kartıyla; POST'u host yürütür (yazma token'ı ayrı Keychain öğesi).
  const coolifyYazma = new CoolifyYazmaServisi({
    db: k.db, etkin: k.etkin, sirOku: k.sirOku, paneller: (kurumId) => ortamlar.coolifyDurumu(kurumId), yazici: k.yazici,
    fetchSarmalKur: (panel) => new FetchSarmal({ ...ortak, coolifyPanelleri: [panel], varsayilanTelegram: false }), ...saat,
  });
  coolifyYazmaMetotlariKaydet(k.sunucu, coolifyYazma, kayitModu);
  const simdi = simdiServisiKur({
    db: k.db, etkin: k.etkin, kosularDizini: k.kosularDizini, ortamlar, yazici: k.yazici, ...saat,
    projeYolu,
    ...(k.bildirim === undefined ? {} : { bildirim: k.bildirim }),
  });
  simdiMetotlariKaydet(k.sunucu, simdi, kayitModu);
  // Tam tik çalışmazken de bitiş/onay bildirimleri aynı imleçle kuyruğa girer (süreç/ağ yok).
  const isBildirim = k.bildirim === undefined ? undefined : new SimdiIsBildirimleri(k.db, k.bildirim);
  const zaman = k.dikis.saat ?? Date.now;
  // Keşif gözlemi Onay kutusuna geç bağlanır (öneri katmanı keşif deposunu okur).
  let oneri: OneriKatmani | null = null;
  let bakim: BakimKatmani | null = null;
  let fatura: FaturaKatmani | null = null;
  let fiyat: FiyatKatmani | null = null;
  let netlestirme: NetlestirmeKatmani | null = null;
  const kesif = kesifKur({
    sunucu: k.sunucu, db: k.db, etkin: k.etkin, yazici: k.yazici, coolify: () => ortamlar.coolifyDurumu(), dikis: k.dikis,
    ...(k.finansGorunumu === undefined ? {} : { finansGorunumu: k.finansGorunumu }),
    gozlemSonrasi: (aday, once, yeni) => { oneri?.servis.kesifGozlemi(aday, once, yeni); },
  });
  if (k.oneri !== undefined) {
    oneri = oneriKur({
      ...k.oneri, sunucu: k.sunucu, db: k.db, etkin: k.etkin, yazici: k.yazici, sirOku: k.sirOku, kesif: kesif.servis,
      ortamlar, dikis: k.dikis, bakim: () => bakim?.servis ?? null, fatura: () => fatura?.servis ?? null,
      fiyat: () => fiyat?.yazim ?? null, kur: () => bakim?.kur ?? null,
      ilkMs: k.dikis.kesif?.ilkTaramaMs ?? KESIF_ILK_TARAMA_MS,
    });
    bakim = bakimKur(k.sunucu, k.oneri.musteri, oneri.servis, zaman, k.dikis.kur);
    fatura = faturaKur(k.sunucu, k.oneri.musteri, oneri.servis, zaman);
    fiyat = fiyatKur(k.sunucu, k.oneri.musteri, oneri.servis, zaman, () => bakim?.servis ?? null,
      () => k.etkin()?.fiyat?.kalibrasyonOnDolgu);
    ekIsKur({
      sunucu: k.sunucu, musteri: k.oneri.musteri.depo, fiyat: fiyat.servis, oneri: oneri.servis, bag: oneri.bag.depo,
      bakim: () => bakim?.servis ?? null, etkin: k.etkin, saat: zaman,
      ...(k.oneri.envanterDepo === undefined ? {} : { envanterDepo: k.oneri.envanterDepo }),
      ...(k.oneri.ekIsCikarim === undefined ? {} : { cikarim: k.oneri.ekIsCikarim }),
    });
    eksikKur({ sunucu: k.sunucu, db: k.db, musteri: k.oneri.musteri.depo, oneri: oneri.servis, saat: zaman });
    netlestirme = netlestirmeKur({
      sunucu: k.sunucu, db: k.db, etkin: k.etkin, ofisYamlYolu: k.ofisYamlYolu, yazici: k.yazici,
      musteri: k.oneri.musteri, bagDepo: oneri.bag.depo, defter: k.oneri.defter, kesif: kesif.servis,
      ortamlar, coolifyEnvanter: oneri.envanter,
      ...(k.oneri.envanterDepo === undefined ? {} : { envanterDepo: k.oneri.envanterDepo }),
      ...(k.oneri.yamlBagi === undefined ? {} : { yamlBagi: k.oneri.yamlBagi }),
      ...(k.oneri.faturalar === undefined ? {} : { faturalar: k.oneri.faturalar }), ...saat,
    });
  }
  return {
    simdi, ortamlar, coolifyYazma, kesif, oneri, netlestirme,
    bakim: () => bakim?.servis ?? null, fatura: () => fatura?.servis ?? null,
    panelUrl: (hedef, projeId) => coolifyPanelUrl(k.etkin(), hedef, projeId),
    tikBaslat(gerekli) {
      let suren: Promise<unknown> | null = null;
      const zamanlayici = setInterval(() => {
        if (suren !== null) return;
        if (gerekli()) {
          suren = simdi.tik(false).catch(() => false).finally(() => { suren = null; });
        } else if (isBildirim !== undefined) {
          try {
            if (isBildirimiBekliyor(k.db)) isBildirim.tik(zaman());
          } catch {
            // Bildirim tiki sonraki turda yeniden dener.
          }
        }
      }, SIMDI_TIK_MS);
      zamanlayici.unref();
      const kesifDurdur = kesif.tikBaslat();
      const oneriDurdur = oneri?.tikBaslat();
      const bakimDurdur = bakim?.tikBaslat();
      const faturaDurdur = fatura?.tikBaslat();
      const fiyatDurdur = fiyat?.tikBaslat();
      return async () => {
        clearInterval(zamanlayici);
        await bakimDurdur?.();
        await faturaDurdur?.();
        await fiyatDurdur?.();
        await suren;
        await kesifDurdur();
        await oneriDurdur?.();
      };
    },
  };
}

/** Coolify paneli var mı (yapılandırmada en az bir panel). */
export function coolifyPaneliVar(veri: OfisYaml | null): boolean {
  return (veri?.ortamlar?.coolify?.length ?? 0) > 0;
}

/**
 * Deploy kartının "Panelde aç" adresi: önce hedefle aynı kimlikli panel, sonra projenin
 * `canli.coolify.panel` paneli. Yalnız onaylı yapılandırmadaki https adresi döner.
 */
export function coolifyPanelUrl(veri: OfisYaml | null, hedef: string, projeId: string | null): string | undefined {
  const paneller = veri?.ortamlar?.coolify ?? [];
  const projePaneli = projeId === null ? undefined : veri?.projeler?.[projeId]?.canli?.coolify?.panel;
  const panel = paneller.find((p) => p.id === hedef) ?? paneller.find((p) => p.id === projePaneli);
  if (panel === undefined) return undefined;
  try {
    const url = new URL(panel.url);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

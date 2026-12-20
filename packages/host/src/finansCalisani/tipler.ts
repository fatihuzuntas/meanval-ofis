// Finans çalışanı ortak tipleri: host servislerine dar kapılar (test sahteleriyle değişebilir) ve koşu bağlamı.
// Kapılar RPC işleyicilerinin çağırdığı servis yöntemleriyle aynıdır; yazım yine Onay kutusu hattından gider.
import type {
  MusteriEksikIslemAcParams, MusteriEksikIslemAcSonucu, MusteriEksikKartAcParams, MusteriEksikKartAcSonucu,
  MusteriEksiklerSonucu, OneriKarti, OneriListeParams, OneriListeSonucu, OneriOnizleme, OneriOnizleParams,
  OneriUygulaParams, SiteIsiKartAcParams, SiteIsiKartAcSonucu,
} from '@ofis/contracts';
import type { BakimServisi } from '../bakim/servis.js';
import type { Db } from '../db.js';
import type { FaturaDepo } from '../fatura/depo.js';
import type { FaturaServisi } from '../fatura/servis.js';
import type { MusteriServisi } from '../musteri/servis.js';
import type { OneriKancalari } from '../oneri/rpc.js';

/** Araç hatası: kod modele döner (ad ve tutar taşımaz). */
export class FinansHatasi extends Error {
  constructor(readonly kod: string, mesaj: string) {
    super(mesaj);
    this.name = 'FinansHatasi';
  }
}

export type KartOzeti = Pick<OneriKarti, 'id' | 'durum' | 'bekleyenMakbuz' | 'hata'>;

/** `OneriUygulayici` kapısı (`oneri.onizle` / `oneri.uygula` ile aynı yöntemler). */
export interface UygulayiciKapisi {
  onizle(p: OneriOnizleParams): Pick<OneriOnizleme, 'onayId' | 'hash'>;
  uygula(p: OneriUygulaParams): Promise<{ kart: KartOzeti }>;
}

export type MusteriKapisi = Pick<MusteriServisi,
  'depo' | 'liste' | 'detay' | 'finansDokumu' | 'esitle' | 'esitleTaze' | 'yansimaGuncelMi'>;
export type BakimKapisi = Pick<BakimServisi, 'durum' | 'serit' | 'hazirMi'>;
export type FaturaKapisi = Pick<FaturaServisi, 'kuyruk' | 'kartAc' | 'hazirMi'> & {
  readonly depo: Pick<FaturaDepo, 'gerekliIsaretler' | 'gerekliYaz' | 'elleSil'>;
};

/** Araçların kullandığı servisler; `baslat/finansCalisani.ts` gerçek servislerden kurar. */
export interface FinansServisleri {
  db: Db;
  musteri: MusteriKapisi;
  oneriListe(p: OneriListeParams): OneriListeSonucu;
  uygulayici: UygulayiciKapisi;
  /** `oneri.onizle` öncesi kanca (kur önbelleği); hatası yutulur. */
  onizlemeOncesi?: OneriKancalari['onizlemeOncesi'];
  /** `oneri.uygula` sonrası kanca (elle kur izi); hatası yutulur. */
  uygulamaSonrasi?: OneriKancalari['uygulamaSonrasi'];
  eksikler(): MusteriEksiklerSonucu;
  kayitKartAc(p: MusteriEksikKartAcParams): MusteriEksikKartAcSonucu;
  islemAc(p: MusteriEksikIslemAcParams): MusteriEksikIslemAcSonucu;
  siteKartAc(p: SiteIsiKartAcParams): SiteIsiKartAcSonucu;
  bakim(): BakimKapisi | null;
  /** Etkin katalogdaki bakım tarifesi; katalog yoksa null. */
  tarife(): unknown;
  fatura(): FaturaKapisi | null;
  /** Müşterinin onaylı proje/repo/klasör bağlarından yerel proje kökleri. */
  projeYollari(musteriId: string): readonly { projeId: string | null; yol: string }[];
  /** İlk commit zamanı (ms): önbellek, yoksa sertleştirilmiş yerel git. */
  ilkCommit(yol: string, projeId: string | null): Promise<number | null>;
  saat(): number;
  /** Etkin Showcase hedefi yansımanın kaynak hedefiyle aynı mı (bağ kalktıysa eski defter açılmaz). */
  hedefGecerli(): boolean;
}

/** Koşu başına bağlam: araç işleyicileri bu kapanışla çalışır (sunucu koşu başına yeni kurulur). */
export interface FinansKosu {
  runId: string;
  gorevId: string;
  /** Doğrudan yazım (kullanıcı görevi + `FINANS_DOGRUDAN_YAZIM`); değilse yalnız kart açılır. */
  dogrudan: boolean;
  /** Yazım araçları var mı (yalnız `tam` erişim); değilse sunucu salt okuma araçlarıyla kurulur. */
  yazabilir: boolean;
  yazimSayisi: number;
  /** Bu koşuda `musteri_detay` ile okunan müşteriler: doğrudan yazım yalnız bunlara. */
  okunanMusteriler: Set<string>;
  kayitModuAcik(): boolean;
  /** Koşu hâlâ etkin mi (iptal edilen koşunun yazımı durur). */
  surer(): boolean;
}

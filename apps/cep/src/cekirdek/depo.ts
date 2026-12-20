// Telefon kalıcı deposu arayüzü (IndexedDB uygulaması idbDepo.ts) ve testler için bellek deposu.
import type { KriptoAnahtari, RoleCercevesi, TekrarDeposu, TelYukTuru, UcAnahtari, Zarf } from '@ofis/mobil-protokol';

export type CihazAnahtarlari = { x: UcAnahtari; e: UcAnahtari };

export type EslemeBilgisi = {
  cihazId: string;
  eslemeId: string;
  macX: string;
  macE: string;
  roleUrl: string;
  durum: 'bekliyor' | 'etkin';
  eslendi: number;
};

/** SAS onayı bekleyen yeni eşleme; etkin olana dek mevcut eşleme ve yerel veri korunur. */
export type BekleyenEsleme = { anahtarlar: CihazAnahtarlari; bilgi: EslemeBilgisi };

export type GidenDurumu = 'telefonda' | 'rolede' | 'kapandi' | 'suresi_doldu' | 'reddedildi';

export type GidenSonucu = {
  durum: 'tamam' | 'zaten' | 'ret' | 'belirsiz';
  kod?: string;
  mesaj?: string;
  gorevId?: string;
};

export type GidenKayit = {
  islemId: string;
  zarfId: string;
  tur: TelYukTuru;
  zarf: Zarf;
  durum: GidenDurumu;
  olusturuldu: number;
  deneme: number;
  sonrakiDeneme: number;
  onkosul?: string[];
  sahip?: string;
  hataKodu?: string;
  sonuc?: GidenSonucu;
};

export type AdimKaydi = { taban: number; adim: number };
export type ErtelemeIstegi = { islemId: string; pushId: string; fireId: string; tabanRevizyon: number; istendi: number };
export type BekleyenErteleme = ErtelemeIstegi & { adim: number; roleBekliyor: boolean };
export type PushDurumu = Extract<RoleCercevesi, { t: 'push.durum' }>['durum'];
export type KaliciDepolama = 'verildi' | 'verilmedi' | 'desteklenmiyor';

export type SifreliKayit = { iv: string; veri: string };

export type KilitAyari = {
  yontem: 'yok' | 'webauthn' | 'pin';
  kimlikId?: string;
  pinTuz?: string;
  pinOzet?: string;
  iterasyon?: number;
  /** Yeni kurulan PIN'in hane sayısı (eski kurulumlarda yok). */
  pinUzunluk?: number;
  /** Son başarılı kilit açma zamanı (ms); 6 saat boyunca kilit sorulmaz. */
  sonAcilis?: number;
  yanlis: number;
  beklemeBitis: number | null;
};

export const VARSAYILAN_KILIT: KilitAyari = { yontem: 'yok', yanlis: 0, beklemeBitis: null };

/** PWA ve service worker aynı depoyu paylaşır; sayaç artışları tek işlemde yapılır. */
export interface CepDepo {
  readonly tekrar: TekrarDeposu;
  anahtarlarAl(): Promise<CihazAnahtarlari | null>;
  anahtarlarYaz(a: CihazAnahtarlari): Promise<void>;
  eslemeAl(): Promise<EslemeBilgisi | null>;
  eslemeYaz(e: EslemeBilgisi): Promise<void>;
  bekleyenEslemeAl(): Promise<BekleyenEsleme | null>;
  bekleyenEslemeYaz(b: BekleyenEsleme): Promise<void>;
  bekleyenEslemeSil(): Promise<void>;
  /** Onaylanan bekleyen eşlemeye tek işlemde geçer: kilit ve yönetici anahtarı dışında her şey silinir, yeni anahtar ve eşleme yazılır. */
  eslemeyeGec(b: BekleyenEsleme): Promise<void>;
  /** Giden sırasını atomik artırır; yeni değeri döner (ilk değer 1). */
  siraArtir(): Promise<number>;
  gidenAl(islemId: string): Promise<GidenKayit | null>;
  gidenYaz(k: GidenKayit): Promise<void>;
  /** Kayıtların hepsini tek işlemde yazar (fotoğraflı iş). */
  gidenTopluYaz(kayitlar: readonly GidenKayit[]): Promise<void>;
  gidenListe(): Promise<GidenKayit[]>;
  gidenSil(islemId: string): Promise<void>;
  /** En yüksek tabanı ve önceki adımı döner; ertelemede adım aynı işlemde artar. */
  adimKullan(fireId: string, tabanAday: number, ertele: boolean): Promise<AdimKaydi>;
  ertelemeBaslat(k: ErtelemeIstegi): Promise<BekleyenErteleme>;
  ertelemeListe(): Promise<BekleyenErteleme[]>;
  ertelemeYaz(k: BekleyenErteleme): Promise<void>;
  ertelemeSil(islemId: string): Promise<void>;
  pushDurumuAl(): Promise<PushDurumu | null>;
  pushDurumuYaz(durum: PushDurumu): Promise<void>;
  kaliciDepolamaAl(): Promise<KaliciDepolama | null>;
  kaliciDepolamaYaz(durum: KaliciDepolama): Promise<void>;
  onbellekAnahtariAl(): Promise<KriptoAnahtari | null>;
  onbellekAnahtariYaz(a: KriptoAnahtari): Promise<void>;
  onbellekAl(anahtar: string): Promise<SifreliKayit | null>;
  onbellekYaz(anahtar: string, kayit: SifreliKayit): Promise<void>;
  onbellekSil(anahtar: string): Promise<void>;
  kilitAl(): Promise<KilitAyari>;
  kilitYaz(k: KilitAyari): Promise<void>;
  /** Yönetici (kök) komut onayı için Ed25519 anahtarı; eşlemeden bağımsızdır. */
  yoneticiAnahtariAl(): Promise<UcAnahtari | null>;
  yoneticiAnahtariYaz(a: UcAnahtari): Promise<void>;
  yoneticiAnahtariSil(): Promise<void>;
  /** "Bu cihazı unut": her şeyi (yönetici anahtarı dahil) siler. */
  hepsiniSil(): Promise<void>;
}

type SiraKaydi = { gonderen: string; sira: number; saklaBitis: number };

/** Tekrar kaydı (bellek); IndexedDB sürümü aynı mantığı uygular. */
export class BellekTekrar implements TekrarDeposu {
  readonly idler = new Map<string, SiraKaydi>();
  readonly siralar = new Map<string, string>();

  gorulduMu(id: string): boolean {
    return this.idler.has(id);
  }

  siraVarMi(gonderen: string, sira: number): string | null {
    return this.siralar.get(`${gonderen}|${sira}`) ?? null;
  }

  kaydet(id: string, gonderen: string, sira: number, saklaBitis: number): void {
    this.idler.set(id, { gonderen, sira, saklaBitis });
    this.siralar.set(`${gonderen}|${sira}`, id);
  }

  temizle(simdi: number): void {
    for (const [id, k] of this.idler) {
      if (k.saklaBitis >= simdi) continue;
      this.idler.delete(id);
      this.siralar.delete(`${k.gonderen}|${k.sira}`);
    }
  }
}

/** Testler için bellek deposu. */
export class BellekDepo implements CepDepo {
  readonly tekrar = new BellekTekrar();
  anahtarlar: CihazAnahtarlari | null = null;
  esleme: EslemeBilgisi | null = null;
  bekleyen: BekleyenEsleme | null = null;
  sira = 0;
  readonly giden = new Map<string, GidenKayit>();
  readonly adimlar = new Map<string, AdimKaydi>();
  private readonly ertelemeler = new Map<string, BekleyenErteleme>();
  private pushDurumu: PushDurumu | null = null;
  private kaliciDepolama: KaliciDepolama | null = null;
  onbellekAnahtari: KriptoAnahtari | null = null;
  readonly onbellek = new Map<string, SifreliKayit>();
  kilit: KilitAyari = { ...VARSAYILAN_KILIT };
  yoneticiAnahtari: UcAnahtari | null = null;

  async anahtarlarAl() {
    return this.anahtarlar;
  }
  async anahtarlarYaz(a: CihazAnahtarlari) {
    this.anahtarlar = a;
  }
  async eslemeAl() {
    return this.esleme;
  }
  async eslemeYaz(e: EslemeBilgisi) {
    this.esleme = { ...e };
  }
  async bekleyenEslemeAl() {
    return this.bekleyen === null ? null : { anahtarlar: this.bekleyen.anahtarlar, bilgi: { ...this.bekleyen.bilgi } };
  }
  async bekleyenEslemeYaz(b: BekleyenEsleme) {
    this.bekleyen = { anahtarlar: b.anahtarlar, bilgi: { ...b.bilgi } };
  }
  async bekleyenEslemeSil() {
    this.bekleyen = null;
  }
  async eslemeyeGec(b: BekleyenEsleme) {
    const { kilit, yoneticiAnahtari } = this;
    await this.hepsiniSil();
    this.kilit = kilit;
    this.yoneticiAnahtari = yoneticiAnahtari;
    this.anahtarlar = b.anahtarlar;
    this.esleme = { ...b.bilgi };
  }
  async siraArtir() {
    this.sira += 1;
    return this.sira;
  }
  async gidenAl(islemId: string) {
    const k = this.giden.get(islemId);
    return k === undefined ? null : structuredClone(k);
  }
  async gidenYaz(k: GidenKayit) {
    this.giden.set(k.islemId, structuredClone(k));
  }
  async gidenTopluYaz(kayitlar: readonly GidenKayit[]) {
    for (const k of kayitlar) this.giden.set(k.islemId, structuredClone(k));
  }
  async gidenListe() {
    return [...this.giden.values()].map((k) => structuredClone(k)).sort((a, b) => a.olusturuldu - b.olusturuldu);
  }
  async gidenSil(islemId: string) {
    this.giden.delete(islemId);
  }
  async adimKullan(fireId: string, tabanAday: number, ertele: boolean) {
    return this.adimiKaydet(fireId, tabanAday, ertele);
  }
  private adimiKaydet(fireId: string, tabanAday: number, ertele: boolean) {
    const mevcut = this.adimlar.get(fireId);
    const taban = Math.max(tabanAday, mevcut?.taban ?? tabanAday);
    const adim = mevcut?.adim ?? 0;
    this.adimlar.set(fireId, { taban, adim: adim + (ertele ? 1 : 0) });
    return { taban, adim };
  }
  async ertelemeBaslat(k: ErtelemeIstegi): Promise<BekleyenErteleme> {
    const { taban, adim } = this.adimiKaydet(k.fireId, k.tabanRevizyon, true);
    const kayit = { ...k, tabanRevizyon: taban, adim, roleBekliyor: true };
    this.ertelemeler.set(k.islemId, kayit);
    return { ...kayit };
  }
  async ertelemeListe() {
    return [...this.ertelemeler.values()].map((k) => ({ ...k }));
  }
  async ertelemeYaz(k: BekleyenErteleme) {
    this.ertelemeler.set(k.islemId, { ...k });
  }
  async ertelemeSil(islemId: string) {
    this.ertelemeler.delete(islemId);
  }
  async pushDurumuAl() {
    return this.pushDurumu;
  }
  async pushDurumuYaz(durum: PushDurumu) {
    this.pushDurumu = durum;
  }
  async kaliciDepolamaAl() {
    return this.kaliciDepolama;
  }
  async kaliciDepolamaYaz(durum: KaliciDepolama) {
    this.kaliciDepolama = durum;
  }
  async onbellekAnahtariAl() {
    return this.onbellekAnahtari;
  }
  async onbellekAnahtariYaz(a: KriptoAnahtari) {
    this.onbellekAnahtari = a;
  }
  async onbellekAl(anahtar: string) {
    return this.onbellek.get(anahtar) ?? null;
  }
  async onbellekYaz(anahtar: string, kayit: SifreliKayit) {
    this.onbellek.set(anahtar, { ...kayit });
  }
  async onbellekSil(anahtar: string) {
    this.onbellek.delete(anahtar);
  }
  async kilitAl() {
    return { ...this.kilit };
  }
  async kilitYaz(k: KilitAyari) {
    this.kilit = { ...k };
  }
  async yoneticiAnahtariAl() {
    return this.yoneticiAnahtari;
  }
  async yoneticiAnahtariYaz(a: UcAnahtari) {
    this.yoneticiAnahtari = a;
  }
  async yoneticiAnahtariSil() {
    this.yoneticiAnahtari = null;
  }
  async hepsiniSil() {
    this.anahtarlar = null;
    this.esleme = null;
    this.bekleyen = null;
    this.sira = 0;
    this.giden.clear();
    this.adimlar.clear();
    this.ertelemeler.clear();
    this.pushDurumu = null;
    this.kaliciDepolama = null;
    this.onbellekAnahtari = null;
    this.onbellek.clear();
    this.kilit = { ...VARSAYILAN_KILIT };
    this.yoneticiAnahtari = null;
    this.tekrar.idler.clear();
    this.tekrar.siralar.clear();
  }
}

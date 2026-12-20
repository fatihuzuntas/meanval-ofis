// Röle bağlantısı durum makinesi (mobil-uygulama §7, §11): Mac'ten röleye GİDEN tek WSS. El sıkışma
// merhaba → meydan → kanit (Ed25519) → hazir; nabız 25 sn, arada çerçeve gelmeyen iki yanıtsız nabızda yeniden bağlanma;
// geri çekilme 1..60 sn ±%20. Yapılandırma yoksa hiçbir ağ çağrısı yapılmaz. Model çağrısı yok.
import {
  ed25519Imzala, geriCekilmeMs, MAC_KIMLIGI, NABIZ_ARALIGI_MS, NABIZ_YANIT_BEKLEME_MS, RoleCercevesiSemasi,
  utf8, WS_KAPANIS, WS_SURUMU, wsKanitMesaji, b64e,
  type IstemciCercevesi, type RoleCercevesi, type RoleHataKodu,
} from '@ofis/mobil-protokol';
import type { MobilKopruDurumu } from '@ofis/contracts';
import { wsAc, type WsBaglantisi, type WsFabrikasi } from '../ag/wsSarmal.js';
import type { MacAnahtarlari } from './anahtarlar.js';

/** Testte elle ilerletilen zamanlayıcı enjekte edilir. */
export interface Zamanlayici {
  sonra(ms: number, fn: () => void): () => void;
}

export const gercekZamanlayici: Zamanlayici = {
  sonra(ms, fn) {
    const t = setTimeout(fn, ms);
    t.unref();
    return () => clearTimeout(t);
  },
};

/** El sıkışma (meydan + kanıt + hazır) üst süresi. */
export const EL_SIKISMA_MS = 15_000;
/** Başka oturum (4409) sonrası bekleme. */
const BASKA_OTURUM_MS = 60_000;
/** Bariyer nabızları ayrı aralıkta: düzenli nabzın (saat) yanıtı bariyeri çözmez. */
const BARIYER_TABANI = 2 ** 52;
export const BARIYER_MS = 10_000;

/** Bariyer sonucu: röle önceki çerçeveleri işledi (arada gelen kimliksiz `hata` kodlarıyla) ya da bilinmiyor. */
export type BariyerSonucu = { tamam: true; hatalar: RoleHataKodu[] } | { tamam: false };

export interface KarsiDurumu {
  cevrimici: boolean;
  sonGorulme: number | null;
}

export interface RoleBaglantiSecenekleri {
  /** Etkin röle kökü; null → köprü kapalı. */
  hedef: () => string | null;
  anahtarlar: () => Promise<MacAnahtarlari | null>;
  fabrika?: WsFabrikasi;
  saat: () => number;
  zamanlayici?: Zamanlayici;
  rastgele?: () => number;
  log: (satir: string) => void;
  /** `hazir` geldi: giden kutusu ve kuyruk boşaltılır; bitince `canli`. */
  hazir: () => Promise<void>;
  /** El sıkışma dışı röle çerçeveleri. */
  cerceve: (c: RoleCercevesi) => void;
  /** Röle cihaz iptali kapanışı (4403). */
  iptalKapanisi?: () => void;
}

export class RoleBaglantisi {
  readonly #s: RoleBaglantiSecenekleri;
  readonly #z: Zamanlayici;
  #durum: MobilKopruDurumu = 'kapali';
  #ws: WsBaglantisi | null = null;
  #url: string | null = null;
  /** Her bağlantı denemesinin kimliği: eski bağlantının geç olayları yok sayılır. */
  #nesil = 0;
  #deneme = 0;
  #bekleme: (() => void) | null = null;
  #elSikisma: (() => void) | null = null;
  #nabizZamani: (() => void) | null = null;
  #nabizYaniti: (() => void) | null = null;
  #nabizBekliyor = false;
  #kacanNabiz = 0;
  #karsi: KarsiDurumu = { cevrimici: false, sonGorulme: null };
  #bariyerNo = 0;
  readonly #bariyerler = new Map<number, { coz: (s: BariyerSonucu) => void; hatalar: RoleHataKodu[] }>();
  #canliAni: number | null = null;
  #sonBaglanti: number | null = null;
  #durduruldu = false;

  constructor(s: RoleBaglantiSecenekleri) {
    this.#s = s;
    this.#z = s.zamanlayici ?? gercekZamanlayici;
  }

  get durum(): MobilKopruDurumu {
    return this.#durum;
  }

  get karsi(): KarsiDurumu {
    return this.#karsi;
  }

  /** Son `hazir` anı: bundan önce üretilmiş onay kararı çevrimdışı sayılır. */
  get canliAni(): number | null {
    return this.#canliAni;
  }

  get sonBaglanti(): number | null {
    return this.#sonBaglanti;
  }

  /** Röle ile oturum açık mı (boşaltma ya da canlı). */
  get bagli(): boolean {
    return this.#durum === 'bosaltiyor' || this.#durum === 'canli';
  }

  /** Yapılandırmayı uygular: kapalıysa kapatır, hedef değiştiyse yeniden bağlanır, gerekirse bağlanır. */
  denetle(): void {
    if (this.#durduruldu) return;
    const hedef = this.#s.hedef();
    if (hedef === null) {
      this.#birak('kapali');
      return;
    }
    if (this.#url !== null && this.#url !== hedef) {
      this.#s.log('mobil köprü: röle adresi değişti; yeniden bağlanılıyor');
      this.#birak('kapali');
    }
    if (this.#durum === 'kapali' || this.#durum === 'anahtar_yok') void this.#baglan(hedef);
  }

  /** Bekliyorsa hemen bağlan (uyanış, masaüstü isteği). */
  yenidenDene(): void {
    if (this.#durduruldu) return;
    if (this.#durum === 'bekliyor') {
      this.#bekleme?.();
      this.#bekleme = null;
      this.#deneme = 0;
      const hedef = this.#s.hedef();
      if (hedef === null) this.#birak('kapali');
      else void this.#baglan(hedef);
      return;
    }
    this.denetle();
  }

  /** Köprü zamanlayıcısı: uykudan dönünce bekleyen bağlantı hemen denenir, canlı bağlantı yoklanır. */
  tik(uykudanDondu: boolean): void {
    if (uykudanDondu && this.#durum === 'bekliyor') this.yenidenDene();
    else if (uykudanDondu && this.#durum === 'canli') this.#nabizGonder();
    this.denetle();
  }

  /** Oturum açıkken denetim/zarf çerçevesi gönderir. */
  gonder(c: IstemciCercevesi): boolean {
    if (!this.bagli || this.#ws === null) return false;
    return this.#ws.gonder(JSON.stringify(c));
  }

  /**
   * Gönderilmiş denetim çerçevelerinin rölede işlendiğinin kanıtı: röle bir bağlantının çerçevelerini sırayla
   * işler, bu yüzden ayrı aralıktaki bir nabzın yanıtı öncekilerin bittiğini gösterir. Kopma/zaman aşımı → bilinmiyor.
   */
  bariyer(ms = BARIYER_MS): Promise<BariyerSonucu> {
    if (!this.bagli || this.#ws === null) return Promise.resolve({ tamam: false });
    const z = BARIYER_TABANI + (++this.#bariyerNo);
    return new Promise((coz) => {
      let iptal: (() => void) | null = null;
      const bitir = (s: BariyerSonucu): void => { iptal?.(); this.#bariyerler.delete(z); coz(s); };
      this.#bariyerler.set(z, { coz: bitir, hatalar: [] });
      iptal = this.#z.sonra(ms, () => bitir({ tamam: false }));
      if (this.#ws?.gonder(JSON.stringify({ t: 'nabiz', z })) !== true) bitir({ tamam: false });
    });
  }

  #bariyerleriBirak(): void {
    for (const b of [...this.#bariyerler.values()]) b.coz({ tamam: false });
  }

  /** Kalıcı kapanış (host durduruluyor). */
  kapat(): void {
    this.#durduruldu = true;
    this.#birak('kapali');
  }

  #durumYaz(d: MobilKopruDurumu): void {
    this.#durum = d;
  }

  #zamanlayicilariTemizle(): void {
    for (const iptal of [this.#bekleme, this.#elSikisma, this.#nabizZamani, this.#nabizYaniti]) iptal?.();
    this.#bekleme = this.#elSikisma = this.#nabizZamani = this.#nabizYaniti = null;
    this.#nabizBekliyor = false;
    this.#kacanNabiz = 0;
  }

  /** Bağlantıyı yeniden denemeden bırakır. */
  #birak(durum: 'kapali' | 'anahtar_yok'): void {
    this.#nesil++;
    this.#zamanlayicilariTemizle();
    this.#bariyerleriBirak();
    const ws = this.#ws;
    this.#ws = null;
    this.#url = null;
    this.#karsi = { cevrimici: false, sonGorulme: this.#karsi.sonGorulme };
    ws?.kapat(1000);
    this.#durumYaz(durum);
  }

  async #baglan(hedef: string): Promise<void> {
    const nesil = ++this.#nesil;
    this.#url = hedef;
    this.#durumYaz('baglaniyor');
    const anahtar = await this.#s.anahtarlar().catch(() => null);
    if (nesil !== this.#nesil) return;
    if (anahtar === null) {
      this.#url = null;
      this.#durumYaz('anahtar_yok');
      return;
    }
    let ws: WsBaglantisi;
    try {
      ws = wsAc(hedef, {
        izinliKok: hedef,
        ...(this.#s.fabrika === undefined ? {} : { fabrika: this.#s.fabrika }),
        olaylar: {
          acildi: () => { if (nesil === this.#nesil) this.#acildi(); },
          mesaj: (m) => { if (nesil === this.#nesil) void this.#mesaj(m, anahtar, nesil); },
          kapandi: (kod) => { if (nesil === this.#nesil) this.#kapandi(kod); },
          hata: () => undefined,
        },
      });
    } catch {
      this.#s.log('mobil köprü: röle adresi reddedildi');
      this.#yenidenPlanla();
      return;
    }
    if (nesil !== this.#nesil) {
      ws.kapat(1000);
      return;
    }
    this.#ws = ws;
    this.#elSikisma = this.#z.sonra(EL_SIKISMA_MS, () => {
      if (nesil !== this.#nesil || this.bagli) return;
      this.#s.log('mobil köprü: el sıkışma zaman aşımı');
      this.#dusur();
    });
  }

  #acildi(): void {
    this.#durumYaz('dogrulaniyor');
    this.#ws?.gonder(JSON.stringify({ t: 'merhaba', rol: 'mac', kimlik: MAC_KIMLIGI, surum: WS_SURUMU }));
  }

  async #mesaj(metin: string, anahtar: MacAnahtarlari, nesil: number): Promise<void> {
    let ham: unknown;
    try {
      ham = JSON.parse(metin);
    } catch {
      this.#s.log('mobil köprü: çözülemeyen röle çerçevesi');
      return;
    }
    const sonuc = RoleCercevesiSemasi.safeParse(ham);
    if (!sonuc.success) {
      this.#s.log('mobil köprü: geçersiz röle çerçevesi');
      return;
    }
    const c = sonuc.data;
    // Her geçerli çerçeve canlılıktır: büyük uyanış sayfasında nabız yanıtı aynı soketin arkasında gecikebilir.
    if (this.bagli) this.#kacanNabiz = 0;
    switch (c.t) {
      case 'meydan': {
        if (this.#durum !== 'dogrulaniyor') return;
        const imza = await ed25519Imzala(anahtar.ed.gizli, utf8(wsKanitMesaji('mac', MAC_KIMLIGI, c.nonce, c.zaman)));
        if (nesil === this.#nesil) this.#ws?.gonder(JSON.stringify({ t: 'kanit', imza: b64e(imza) }));
        return;
      }
      case 'hazir':
        if (this.#durum !== 'dogrulaniyor') return;
        return this.#hazir(c.karsi, nesil);
      case 'nabiz.yanit': {
        this.#nabizBekliyor = false;
        this.#kacanNabiz = 0;
        const b = this.#bariyerler.get(c.z);
        b?.coz({ tamam: true, hatalar: b.hatalar });
        return;
      }
      case 'hata':
        // Kimliksiz hata bir denetim çerçevesinin reddidir; bekleyen bariyerlere yazılır.
        if (c.id === undefined) for (const b of this.#bariyerler.values()) b.hatalar.push(c.kod);
        if (this.bagli) this.#s.cerceve(c);
        return;
      case 'karsi':
        this.#karsi = { cevrimici: c.cevrimici, sonGorulme: c.sonGorulme };
        this.#s.cerceve(c);
        return;
      default:
        if (this.bagli) this.#s.cerceve(c);
    }
  }

  async #hazir(karsi: KarsiDurumu, nesil: number): Promise<void> {
    this.#elSikisma?.();
    this.#elSikisma = null;
    this.#karsi = karsi;
    this.#canliAni = this.#s.saat();
    this.#sonBaglanti = this.#canliAni;
    this.#deneme = 0;
    this.#durumYaz('bosaltiyor');
    this.#nabizPlanla();
    try {
      await this.#s.hazir();
    } catch {
      this.#s.log('mobil köprü: boşaltma tamamlanamadı');
    }
    if (nesil === this.#nesil && this.#durum === 'bosaltiyor') this.#durumYaz('canli');
  }

  #nabizPlanla(): void {
    const nesil = this.#nesil;
    this.#nabizZamani = this.#z.sonra(NABIZ_ARALIGI_MS, () => {
      if (nesil !== this.#nesil) return;
      this.#nabizGonder();
      this.#nabizPlanla();
    });
  }

  #nabizGonder(): void {
    if (!this.bagli) return;
    const nesil = this.#nesil;
    this.#nabizBekliyor = true;
    this.#ws?.gonder(JSON.stringify({ t: 'nabiz', z: this.#s.saat() }));
    this.#nabizYaniti?.();
    this.#nabizYaniti = this.#z.sonra(NABIZ_YANIT_BEKLEME_MS, () => {
      if (nesil !== this.#nesil || !this.#nabizBekliyor) return;
      this.#kacanNabiz++;
      if (this.#kacanNabiz >= 2) {
        this.#s.log('mobil köprü: nabız yanıtsız; yeniden bağlanılıyor');
        this.#dusur();
      }
    });
  }

  /** Yerel olarak bağlantıyı düşürüp yeniden bağlanmayı planlar. */
  #dusur(): void {
    const ws = this.#ws;
    this.#kapandi(1006);
    ws?.kapat(1000);
  }

  #kapandi(kod: number): void {
    this.#nesil++;
    this.#zamanlayicilariTemizle();
    this.#bariyerleriBirak();
    this.#ws = null;
    this.#karsi = { cevrimici: false, sonGorulme: this.#karsi.sonGorulme };
    if (kod === WS_KAPANIS.cihazIptal) this.#s.iptalKapanisi?.();
    if (kod === WS_KAPANIS.kimlikDogrulanamadi) this.#s.log('mobil köprü: röle Mac anahtarını doğrulayamadı');
    this.#yenidenPlanla(kod === WS_KAPANIS.baskaOturum ? BASKA_OTURUM_MS : undefined);
  }

  #yenidenPlanla(sabitMs?: number): void {
    if (this.#durduruldu) return;
    const hedef = this.#url;
    this.#durumYaz('bekliyor');
    const gecikme = sabitMs ?? geriCekilmeMs(this.#deneme++, (this.#s.rastgele ?? Math.random)());
    const nesil = this.#nesil;
    this.#bekleme = this.#z.sonra(gecikme, () => {
      if (nesil !== this.#nesil || this.#durum !== 'bekliyor') return;
      this.#bekleme = null;
      const guncel = this.#s.hedef();
      if (guncel === null || guncel !== hedef) {
        this.#birak('kapali');
        if (guncel !== null) void this.#baglan(guncel);
        return;
      }
      void this.#baglan(guncel);
    });
  }
}

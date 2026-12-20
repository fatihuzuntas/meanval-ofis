// Finans yenileme zamanlayıcısı ve okuma servisi (plan §20.5, M1 kabul 6, 10, 14, S7 §6).
// Açılışta + 15 dk'da bir YALNIZ tünelsiz HTTPS + okuma token'ıyla yeniler.
// Erişim yoksa "elle yenile" + eski veri etiketi görünür; SSH tüneli ve onay kartı ASLA üretilmez.
import type { FinansDurum, FinansGorunumu, FinansHataKaydi, Olay, ShowcaseFinansOzeti } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import {
  finansIzinZamani,
  finansSnapshotDeposuOlustur,
  type FinansSnapshotDeposu,
  type FinansSnapshotKaydi,
} from './depo.js';
import { finansGorunumuHesapla } from './hesap.js';
import type { FinansIstemcisi } from './istemci.js';
import { domainKimlikleriniKoru } from '../showcase/finansSemasi.js';

export const VARSAYILAN_YENILEME_DK = 15;
const DAKIKA_MS = 60_000;

export function finansDurumuBelirle(
  kayit: FinansSnapshotKaydi | null, simdiMs: number, yenilemeDk = VARSAYILAN_YENILEME_DK,
): FinansDurum {
  const sonBasarili = kayit?.sonBasariliYenilemeMs ?? null;
  if (sonBasarili === null) return 'erisim_yok';
  if (kayit?.elleYenileGerekli === true || simdiMs - sonBasarili > 2 * yenilemeDk * DAKIKA_MS) return 'eski';
  return 'guncel';
}

export interface FinansZamanlayiciSecenekleri {
  /** DB verilirse env_snapshot(kind='finance') kalıcı kullanılır; verilmezse bellek içi depo. */
  db?: Db;
  depo?: FinansSnapshotDeposu;
  /** Yapılandırılmamışsa (null/undefined) ağ çağrısı yapılmaz; elle yenile + eski veri gösterilir. */
  istemci?: FinansIstemcisi | null;
  yayinci?: Pick<OlayYazici, 'yaz'>;
  /** ofis.yaml `finans.yenilemeDk` (varsayılan 15 dk). */
  yenilemeDk?: number;
  saat?: () => number;
}

function bellekDeposuOlustur(): FinansSnapshotDeposu {
  let kayit: FinansSnapshotKaydi | null = null;
  return {
    oku: () => kayit,
    basariliKaydet(ozet: ShowcaseFinansOzeti, simdiMs: number) {
      kayit = {
        surum: 1,
        ozet,
        sonBasariliYenilemeMs: simdiMs,
        sonDenemeMs: simdiMs,
        elleYenileGerekli: false,
        hatalar: (kayit?.hatalar ?? []).slice(-20),
      };
      return kayit;
    },
    hataKaydet(hata: FinansHataKaydi, elleYenileGerekli: boolean, simdiMs: number) {
      kayit = {
        surum: 1,
        ozet: kayit?.ozet ?? null,
        sonBasariliYenilemeMs: kayit?.sonBasariliYenilemeMs ?? null,
        sonDenemeMs: simdiMs,
        elleYenileGerekli,
        hatalar: [...(kayit?.hatalar ?? []), hata].slice(-20),
        ...(hata.retryAfterSn === undefined ? {} : { sonrakiIzinliMs: finansIzinZamani(hata, simdiMs) }),
      };
      return kayit;
    },
    erisimYokKaydet(simdiMs: number) {
      kayit = {
        surum: 1,
        ozet: kayit?.ozet ?? null,
        sonBasariliYenilemeMs: kayit?.sonBasariliYenilemeMs ?? null,
        sonDenemeMs: simdiMs,
        elleYenileGerekli: true,
        hatalar: (kayit?.hatalar ?? []).slice(-20),
      };
      return kayit;
    },
  };
}

export class FinansServisi {
  readonly #depo: FinansSnapshotDeposu;
  readonly #istemci: FinansIstemcisi | null;
  readonly #yayinci: Pick<OlayYazici, 'yaz'> | undefined;
  #yenilemeDk = VARSAYILAN_YENILEME_DK;
  readonly #saat: () => number;
  #zamanlayici: NodeJS.Timeout | null = null;
  #aktifYenileme: Promise<FinansGorunumu> | null = null;
  /** CRM hedefi her değiştiğinde artar; eski revizyonla başlamış isteğin sonucu yazılmaz. */
  #hedefRevizyonu = 0;
  #kapali = false;

  constructor(sec: FinansZamanlayiciSecenekleri = {}) {
    this.#depo = sec.depo ?? (sec.db ? finansSnapshotDeposuOlustur(sec.db) : bellekDeposuOlustur());
    this.#istemci = sec.istemci ?? null;
    this.#yayinci = sec.yayinci;
    this.#saat = sec.saat ?? Date.now;
    this.araligiAyarla(sec.yenilemeDk);
  }

  get calisiyor(): boolean {
    return this.#zamanlayici !== null;
  }

  /**
   * Açılışta tek yenileme dener ve 15 dk aralıklı arka plan döngüsünü kurar.
   * Erişim yolu yoksa tünel açmaz, onay kartı üretmez; yalnız yerel durumu günceller.
   */
  baslat(): Promise<FinansGorunumu> {
    this.#kapali = false;
    if (this.#zamanlayici === null) this.#zamanlayiciKur();
    return this.#arkaPlanTiki();
  }

  araligiAyarla(dk = VARSAYILAN_YENILEME_DK): void {
    if (!Number.isFinite(dk) || dk <= 0) throw new RangeError('yenilemeDk pozitif olmalıdır');
    if (this.#yenilemeDk === dk) return;
    this.#yenilemeDk = dk;
    if (this.#zamanlayici !== null) {
      clearInterval(this.#zamanlayici);
      this.#zamanlayiciKur();
    }
  }

  #zamanlayiciKur(): void {
    this.#zamanlayici = setInterval(() => {
      void this.#arkaPlanTiki();
    }, Math.round(this.#yenilemeDk * DAKIKA_MS));
    this.#zamanlayici.unref();
  }

  /** Arka plan zamanlayıcısını durdurur. */
  durdur(): void {
    this.#kapali = true;
    if (this.#zamanlayici !== null) {
      clearInterval(this.#zamanlayici);
      this.#zamanlayici = null;
    }
  }

  /**
   * CRM hedefi değişti ya da kaldırıldı: süren istek geçersizdir (sonucu yazılmaz, yeni istek onu
   * paylaşmaz) ve eski hedefin anlığı `eski` olur; vade kuyruğu onu kullanmaz.
   */
  hedefDegisti(): void {
    this.#hedefRevizyonu += 1;
    this.#aktifYenileme = null;
    this.#depo.erisimYokKaydet(this.#saat());
  }

  /**
   * Ağ çağrısı yapmadan son kaydedilmiş env_snapshot(kind='finance') üzerinden
   * güncel Europe/Istanbul iş gününe göre görünümü hesaplar (0 token, 0 ağ).
   */
  gorunumAl(): FinansGorunumu {
    const simdiMs = this.#saat();
    const kayit = this.#depo.oku();
    const sonBasarili = kayit?.sonBasariliYenilemeMs ?? null;
    const elleYenileGerekli = kayit?.elleYenileGerekli ?? this.#istemci === null;
    const durum = finansDurumuBelirle(kayit, simdiMs, this.#yenilemeDk);
    return finansGorunumuHesapla({
      ozet: kayit?.ozet ?? null,
      simdiMs,
      sonBasariliYenilemeMs: sonBasarili,
      durum,
      elleYenileGerekli,
      hatalar: kayit?.hatalar ?? [],
    });
  }

  /**
   * Tek seferlik yenileme (`elle: true` kullanıcı tetiği, `false` arka plan tiki).
   * Eşzamanlı çağrılar aynı aktif isteği paylaşır.
   */
  yenile(sec: { elle?: boolean } = {}): Promise<FinansGorunumu> {
    if (this.#aktifYenileme !== null) return this.#aktifYenileme;
    const kayit = this.#depo.oku();
    // Eski anlıklarda bekleme ayrı alana yazılmıyordu.
    const sonHata = kayit?.hatalar.at(-1);
    const beklemeSonu = kayit?.sonrakiIzinliMs ?? (
      kayit?.elleYenileGerekli === true && sonHata?.retryAfterSn !== undefined
        ? finansIzinZamani(sonHata, kayit.sonDenemeMs ?? sonHata.zamanMs) : 0
    );
    if (this.#saat() < beklemeSonu) return Promise.resolve(this.gorunumAl());
    const is: Promise<FinansGorunumu> = this.#yenileIc(sec.elle === true).finally(() => {
      if (this.#aktifYenileme === is) this.#aktifYenileme = null;
    });
    this.#aktifYenileme = is;
    return is;
  }

  async #arkaPlanTiki(): Promise<FinansGorunumu> {
    if (this.#kapali) return this.gorunumAl();
    return this.yenile({ elle: false });
  }

  async #yenileIc(elle: boolean): Promise<FinansGorunumu> {
    const simdiMs = this.#saat();
    const revizyon = this.#hedefRevizyonu;
    const gecersiz = () => revizyon !== this.#hedefRevizyonu;
    if (this.#istemci === null) {
      this.#depo.erisimYokKaydet(simdiMs);
      return this.gorunumAl();
    }

    // Arka plan tikinde tünelsiz erişim/token yoksa hata listesini şişirmeden "elle yenile" durumuna geç.
    if (!elle && !(await this.#istemci.erisimHazirMi())) {
      if (gecersiz()) return this.gorunumAl();
      this.#depo.erisimYokKaydet(simdiMs);
      return this.gorunumAl();
    }

    const sonuc = await this.#istemci.ozetGetir();
    const bitisMs = this.#saat();
    if (gecersiz()) return this.gorunumAl();

    if (sonuc.ok) {
      this.#depo.basariliKaydet(domainKimlikleriniKoru(sonuc.ozet, this.#depo.oku()?.ozet?.domains), bitisMs);
      const gorunum = this.gorunumAl();
      this.#olayYayinla(gorunum, bitisMs);
      return gorunum;
    }

    this.#depo.hataKaydet(sonuc.hata, true, bitisMs);
    const gorunum = this.gorunumAl();
    this.#olayYayinla(gorunum, bitisMs);
    return gorunum;
  }

  #olayYayinla(gorunum: FinansGorunumu, ts: number): void {
    if (this.#yayinci === undefined) return;
    // Olay yükünde müşteri adı veya tutar yer almaz (kayıt modu / gizlilik).
    const olay: Olay = {
      type: 'finance.updated',
      ts,
      durum: gorunum.durum,
      isGunu: gorunum.isGunu,
      elleYenileGerekli: gorunum.elleYenileGerekli,
      taksitAdedi: gorunum.taksitler.length,
      hizmetAdedi: gorunum.hizmetler.length,
      hataSayisi: gorunum.hatalar.length,
    };
    this.#yayinci.yaz(olay);
  }
}

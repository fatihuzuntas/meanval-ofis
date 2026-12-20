// Müşteri yansıması servisi: 60 dk'da bir tam kesit çeker (finans zamanlayıcısı deseni). Tek uçuş; 429'da
// `Retry-After` kadar ağ yok; hedef değişince süren isteğin sonucu yazılmaz. Okumalar ağsızdır (son nesil).
// Olay yükünde müşteri adı ve tutar yer almaz.
import type {
  MusteriDetayParams, MusteriDetaySonucu, MusteriEsitleSonucu, MusteriFinansDokumuSonucu, MusteriListeParams, MusteriListeSonucu,
  MusteriSonHata, MusteriYansimaDurumu, OdemeYonu,
} from '@ofis/contracts';
import { MUSTERI_LISTE_AZAMI, MusteriGuncellendiOlaySemasi, MusteriSonHataKoduSemasi } from '@ofis/contracts';
import type { Db } from '../db.js';
import { faturaGerekliMiKur } from '../fatura/isaret.js';
import { bosParaToplami } from '../finans/hesap.js';
import { istanbulGunu } from '../finans/tarih.js';
import type { OlayYazici } from '../olayYazici.js';
import { detayiSigdir, dokumuSigdir, listeyiSigdir } from './butce.js';
import { MusteriDepo, type YansimaDurumu } from './depo.js';
import { finansDokumuGovdesi } from './finansDokumu.js';
import { detayGovdesi, faturaHaritasi, listeSatirlari, odemeYonuBelirle } from './gorunum.js';
import type { KesitIstemcisi } from './istemci.js';

export const MUSTERI_YENILEME_MS = 60 * 60_000;

export class MusteriHatasi extends Error {
  constructor(readonly kod: 'musteri_yok', mesaj = 'Müşteri yansımada yok') {
    super(mesaj);
    this.name = 'MusteriHatasi';
  }
}

export const GIZLI_MUSTERI_LISTESI: MusteriListeSonucu = {
  gizli: true, durum: 'erisim_yok', kesitAt: null, cekildiAt: null, nesil: 0, esitleniyor: false, sonHata: null,
  musteriler: [],
};

export const GIZLI_MUSTERI_FINANS_DOKUMU: MusteriFinansDokumuSonucu = {
  gizli: true, durum: 'erisim_yok', kesitAt: null, cekildiAt: null, nesil: 0, sonHata: null,
  alacaklar: [], alacakToplamAdedi: 0, gecikmisAdedi: 0, acikToplam: bosParaToplami(), gecikmisToplam: bosParaToplami(),
  yenilemeler: [], yenilemeToplamAdedi: 0, tahsilatlar: [], tahsilatToplamAdedi: 0,
};

export const GIZLI_MUSTERI_DETAYI: MusteriDetaySonucu = {
  gizli: true, kesitAt: null, cekildiAt: null, musteri: null, hizmetler: [], odemeler: [], odemeToplamAdedi: 0,
  teklifler: [],
};

export interface MusteriServisSecenekleri {
  db: Db;
  istemci: KesitIstemcisi;
  yayinci?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
}

export class MusteriServisi {
  readonly depo: MusteriDepo;
  readonly #istemci: KesitIstemcisi;
  readonly #yayinci: Pick<OlayYazici, 'yaz'> | undefined;
  readonly #saat: () => number;
  #zamanlayici: NodeJS.Timeout | null = null;
  #aktif: Promise<MusteriEsitleSonucu> | null = null;
  #revizyon = 0;
  #kapali = false;
  readonly #esitlemeSonrasi = new Set<(degisti: boolean) => void>();

  constructor(sec: MusteriServisSecenekleri) {
    this.depo = new MusteriDepo(sec.db);
    this.#istemci = sec.istemci;
    this.#yayinci = sec.yayinci;
    this.#saat = sec.saat ?? Date.now;
  }

  get calisiyor(): boolean {
    return this.#zamanlayici !== null;
  }

  get esitleniyor(): boolean {
    return this.#aktif !== null;
  }

  /** Zamanlayıcıyı kurar; aynı hedeften son başarılı çekim 60 dk'dan yeniyse açılış çekimi atlanır. */
  baslat(): Promise<MusteriEsitleSonucu> {
    this.#kapali = false;
    if (this.#zamanlayici === null) {
      this.#zamanlayici = setInterval(() => { void this.#tik().catch(() => undefined); }, MUSTERI_YENILEME_MS);
      this.#zamanlayici.unref();
    }
    const d = this.depo.durum();
    const taze = d.cekildi_at !== null && d.hedef === this.#istemci.hedef() && this.#saat() - d.cekildi_at < MUSTERI_YENILEME_MS;
    if (taze) return Promise.resolve(this.#sonuc(false));
    return this.#tik();
  }

  durdur(): void {
    this.#kapali = true;
    if (this.#zamanlayici !== null) {
      clearInterval(this.#zamanlayici);
      this.#zamanlayici = null;
    }
  }

  /** Hedef değişti ya da kalktı: süren isteğin sonucu yazılmaz, eski hedefin 429 beklemesi düşer; veri `eski` görünür. */
  hedefDegisti(): void {
    this.#revizyon += 1;
    this.#aktif = null;
    try {
      this.depo.beklemeSil();
    } catch {
      // Silinemezse bekleme yine yalnız eski hedefin verisi varken uygulanır.
    }
  }

  /** Tek uçuş eşitleme; bekleme süresindeyse ağa çıkmadan son durumu döner. */
  esitle(): Promise<MusteriEsitleSonucu> {
    if (this.#aktif !== null) return this.#aktif;
    const d = this.depo.durum();
    const bekle = d.sonraki_izinli_at !== null && this.#saat() < d.sonraki_izinli_at
      && (d.hedef === null || d.hedef === this.#istemci.hedef());
    if (bekle) return Promise.resolve(this.#sonuc(false));
    const is: Promise<MusteriEsitleSonucu> = this.#esitleIc().finally(() => {
      if (this.#aktif === is) this.#aktif = null;
    });
    this.#aktif = is;
    return is;
  }

  /**
   * Yazımdan sonra: süren çekim yazımdan önce başlamış olabilir (eski içerik); o bitince yeniden çeker. Böylece
   * dönen sonuç, çağrıdan sonra başlayan bir GET'i yansıtır.
   */
  async esitleTaze(): Promise<MusteriEsitleSonucu> {
    const suren = this.#aktif;
    if (suren !== null) await suren.catch(() => undefined);
    return this.esitle();
  }

  liste(p: MusteriListeParams = {}): MusteriListeSonucu {
    const d = this.depo.durum();
    const satirlar = listeSatirlari(
      this.depo.musteriler(), this.depo.hizmetler(), this.depo.odemeler(), istanbulGunu(this.#saat()), p.kapsam === 'tumu',
      faturaHaritasi((d.kesit_surumu ?? 0) >= 4 ? this.depo.faturalar() : null), faturaGerekliMiKur(this.depo.db),
    );
    return listeyiSigdir({
      gizli: false, durum: this.#durum(d), kesitAt: d.kesit_at, cekildiAt: d.cekildi_at, nesil: d.nesil,
      esitleniyor: this.esitleniyor, sonHata: sonHata(d),
      musteriler: satirlar.slice(0, MUSTERI_LISTE_AZAMI),
      ...(satirlar.length > MUSTERI_LISTE_AZAMI ? { kirpildi: true } : {}),
    });
  }

  detay(p: MusteriDetayParams): MusteriDetaySonucu {
    const m = this.depo.musteri(p.musteriId);
    if (m === null) throw new MusteriHatasi('musteri_yok');
    const d = this.depo.durum();
    return detayiSigdir({
      gizli: false, kesitAt: d.kesit_at, cekildiAt: d.cekildi_at,
      ...detayGovdesi(m, this.depo.hizmetler(m.id), this.depo.odemeler(m.id), this.depo.teklifler(m.id), istanbulGunu(this.#saat()),
        (d.kesit_surumu ?? 0) >= 4 ? this.depo.faturalar(m.id) : null, faturaGerekliMiKur(this.depo.db)),
    });
  }

  /** Tüm açık alacaklar, etkin hizmet bitişleri ve tahsilatlar; ağsız, yalnız son nesil. */
  finansDokumu(): MusteriFinansDokumuSonucu {
    const d = this.depo.durum();
    const govde = finansDokumuGovdesi(
      this.depo.musteriler(), this.depo.hizmetler(), this.depo.odemeler(), istanbulGunu(this.#saat()),
      faturaHaritasi((d.kesit_surumu ?? 0) >= 4 ? this.depo.faturalar() : null),
    );
    return dokumuSigdir({
      gizli: false, durum: this.#durum(d), kesitAt: d.kesit_at, cekildiAt: d.cekildi_at, nesil: d.nesil, sonHata: sonHata(d),
      ...govde,
    });
  }

  yansimaGuncelMi(): boolean {
    return this.#durum(this.depo.durum()) === 'guncel';
  }

  /** Başarılı eşitleme sonrası dinleyici (bakım, fatura); bırakıcı döner. */
  esitlemeSonrasi(dinleyici: (degisti: boolean) => void): () => void {
    this.#esitlemeSonrasi.add(dinleyici);
    return () => { this.#esitlemeSonrasi.delete(dinleyici); };
  }

  /** `vade.liste` için hizmet kaleminin ödeme yönü; yansımada yoksa, kaynakta silindiyse ya da belirsizse undefined. */
  odemeYonu(hizmetId: string): OdemeYonu | undefined {
    const h = this.depo.hizmet(hizmetId);
    return h === null || h.silindi_at !== null ? undefined : odemeYonuBelirle(h);
  }

  /** Zamanlayıcı ve açılış: erişim (hedef + defter anahtarı) kalktıysa ağsız durur, hata ve olay yazmaz. */
  async #tik(): Promise<MusteriEsitleSonucu> {
    if (this.#kapali) return this.#sonuc(false);
    if (!await this.#istemci.erisimHazirMi().catch(() => false)) {
      this.durdur();
      return this.#sonuc(false);
    }
    return this.esitle();
  }

  async #esitleIc(): Promise<MusteriEsitleSonucu> {
    const revizyon = this.#revizyon;
    const sonuc = await this.#istemci.kesitGetir();
    const simdi = this.#saat();
    if (revizyon !== this.#revizyon) return this.#sonuc(false);
    if (!sonuc.ok) {
      const bekle = sonuc.hata.retryAfterSn === undefined ? null : simdi + sonuc.hata.retryAfterSn * 1000;
      this.depo.hataYaz(sonuc.hata.kod, simdi, bekle);
      this.#olay(false, false);
      return this.#sonuc(false);
    }
    let degisti: boolean;
    try {
      ({ degisti } = this.depo.kesitUygula(sonuc.kesit, sonuc.hedef, simdi));
    } catch {
      // İşlem geri alındı, eski nesil duruyor; başarısız deneme yalnız kodla kaydedilir (veri yok).
      try {
        this.depo.hataYaz('yerel_yazim', simdi, null);
      } catch {
        // Kayıt da yazılamazsa durum değişmez; olay yine gider.
      }
      this.#olay(false, false);
      return this.#sonuc(false);
    }
    for (const dinleyici of this.#esitlemeSonrasi) {
      try {
        dinleyici(degisti);
      } catch {
        // Bekçi bir sonraki tikte yeniden dener.
      }
    }
    this.#olay(true, degisti);
    return this.#sonuc(degisti);
  }

  #durum(d: YansimaDurumu): MusteriYansimaDurumu {
    if (d.cekildi_at === null || d.nesil === 0) return 'erisim_yok';
    const eski = d.hedef !== this.#istemci.hedef() || d.son_hata_kodu !== null
      || this.#saat() - d.cekildi_at > 2 * MUSTERI_YENILEME_MS;
    return eski ? 'eski' : 'guncel';
  }

  #sonuc(degisti: boolean): MusteriEsitleSonucu {
    const d = this.depo.durum();
    return { durum: this.#durum(d), kesitAt: d.kesit_at, cekildiAt: d.cekildi_at, nesil: d.nesil, degisti, sonHata: sonHata(d) };
  }

  #olay(basarili: boolean, degisti: boolean): void {
    if (this.#yayinci === undefined) return;
    const say = (tablo: string): number =>
      this.depo.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tablo} WHERE silindi_at IS NULL`)?.n ?? 0;
    try {
      this.#yayinci.yaz(MusteriGuncellendiOlaySemasi.parse({
        type: 'musteri.guncellendi', ts: this.#saat(), basarili, degisti, nesil: this.depo.durum().nesil,
        musteriAdedi: say('musteri_yansima'), hizmetAdedi: say('hizmet_yansima'),
        odemeAdedi: say('odeme_yansima'), teklifAdedi: say('teklif_yansima'),
      }));
    } catch {
      // Olay yazılamazsa eşitleme sonucu yine geçerlidir.
    }
  }
}

function sonHata(d: YansimaDurumu): MusteriSonHata | null {
  if (d.son_hata_kodu === null) return null;
  const kod = MusteriSonHataKoduSemasi.catch('http_hatasi').parse(d.son_hata_kodu);
  return { kod, zamanMs: d.son_deneme_at ?? 0 };
}

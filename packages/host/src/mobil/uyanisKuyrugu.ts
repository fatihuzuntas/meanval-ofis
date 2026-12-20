// Uyanış kuyruğu boşaltması (mobil-uygulama §4): `bekleyenler` → zarflar → `bekleyen.bitti {kalan}`. Röle
// bağlantı başına imleçle sayfalar (teslimden bağımsız); aynı uyanışın bütün sayfaları `kalan = 0` gelene kadar
// toplanır, sonra küme tek parti olarak işlenir (öncelik bütün kümeye uygulanır: 201. zarftaki iptal 200.
// zarftaki işten önce). Yarım küme (zaman aşımı, gönderim hatası, nesil değişimi) işlenmez ve teslim edilmez;
// zarflar rölede kalır, sonraki bağlantıda baştan yeniden alınır. Tur sınırını aşan dev kuyruk dilim dilim
// işlenir (her dilim kendi içinde öncelikli); yoksa kuyruk hiç erimez.
import { NABIZ_ARALIGI_MS, NABIZ_YANIT_BEKLEME_MS } from '@ofis/mobil-protokol';

export const BOSALTMA_TUR_EN_COK = 10;
/**
 * Sayfa bekleme süresi nabzın bağlantı düşürme eşiğinden (2 kaçan nabız) uzun: röle çerçeveleri sırayla işler,
 * bu süre dolup bağlantı hâlâ ayaktaysa geç sayfa gelmez (istek rölede hata almıştır); yeniden istemek güvenli.
 */
export const BOSALTMA_BEKLEME_MS = 2 * NABIZ_ARALIGI_MS + NABIZ_YANIT_BEKLEME_MS + 15_000;
/** Aynı sayfanın zaman aşımından sonra en çok kaç kez yeniden isteneceği. */
export const BOSALTMA_YENIDEN_EN_COK = 1;
export const BOSALTMA_SAYFA = 200;

export type YarimNeden = 'zaman_asimi' | 'gonderilemedi' | 'nesil';

/** `devam`: tur sınırına ulaşıldı, küme işlendikten sonra kalan sayfalar aynı bağlantıda alınır. */
export type UyanisSonucu = { tamam: true; zarflar: unknown[]; devam: boolean } | { tamam: false; neden: YarimNeden };

type SayfaSonu = { tur: 'bitti'; kalan: number } | { tur: YarimNeden };

export interface UyanisKuyruguSecenekleri {
  gonder: (c: { t: 'bekleyenler'; en: number }) => boolean;
  zamanlayici: { sonra(ms: number, fn: () => void): () => void };
  log: (satir: string) => void;
}

export class UyanisKuyrugu {
  readonly #k: UyanisKuyruguSecenekleri;
  /** Her `hazir` yeni nesil: eski bağlantının boşaltması yenisini bozmaz. */
  #nesil = 0;
  /** Toplanan uyanış kümesi; toplama bitince null (sonraki zarflar canlı yola gider). */
  #toplanan: unknown[] | null = null;
  #sayfaBitis: ((s: SayfaSonu) => void) | null = null;
  /** Sayfa zaman aşımını yeniden kurar: zarf geldikçe sayfa canlıdır (yavaş hatta büyük fotoğraf parçaları). */
  #sayfaUzat: (() => void) | null = null;

  constructor(k: UyanisKuyruguSecenekleri) {
    this.#k = k;
  }

  /**
   * Yeni uyanış: önceki toplama nesil değişimiyle yarım biter. Her tam küme (ya da tur sınırı dilimi) için
   * `isle` çağrılır. Dönüş: bu nesil hâlâ güncel mi (sonraki uyanış adımları yalnız güncelse yürür).
   */
  async bosalt(isle: (zarflar: unknown[]) => Promise<void>): Promise<boolean> {
    const nesil = ++this.#nesil;
    this.#sayfaBitis?.({ tur: 'nesil' });
    for (;;) {
      const s = await this.#topla(nesil);
      if (s.tamam) {
        if (s.devam) this.#k.log(`mobil köprü: uyanış kuyruğu tur sınırını aştı; ${s.zarflar.length} zarf işleniyor, kalanı alınacak`);
        await isle(s.zarflar);
      } else if (s.neden !== 'nesil') {
        this.#k.log(`mobil köprü: uyanış kuyruğu yarım kaldı (${s.neden}); zarflar rölede bekliyor`);
      }
      if (!s.tamam || !s.devam || nesil !== this.#nesil) return nesil === this.#nesil;
    }
  }

  /** Toplama sürerken gelen zarf (sayfa ya da canlı) kümeye eklenir; değilse false. */
  ekle(zarf: unknown): boolean {
    if (this.#toplanan === null) return false;
    this.#toplanan.push(zarf);
    this.#sayfaUzat?.();
    return true;
  }

  bitti(kalan: number): void {
    this.#sayfaBitis?.({ tur: 'bitti', kalan });
  }

  async #topla(nesil: number): Promise<UyanisSonucu> {
    const liste: unknown[] = [];
    this.#toplanan = liste;
    try {
      let yeniden = 0;
      for (let tur = 0; tur < BOSALTMA_TUR_EN_COK;) {
        const son = await this.#sayfa();
        if (nesil !== this.#nesil) return { tamam: false, neden: 'nesil' };
        if (son.tur === 'zaman_asimi' && yeniden < BOSALTMA_YENIDEN_EN_COK) {
          // Geç yanıt artık gelemez (BOSALTMA_BEKLEME_MS); toplanan küme korunur, aynı sayfa yeniden istenir.
          yeniden++;
          continue;
        }
        if (son.tur !== 'bitti') return { tamam: false, neden: son.tur };
        if (son.kalan === 0) return { tamam: true, zarflar: liste, devam: false };
        tur++;
      }
      return { tamam: true, zarflar: liste, devam: true };
    } finally {
      if (this.#toplanan === liste) this.#toplanan = null;
    }
  }

  /** Tek sayfa isteği; `bekleyen.bitti`, zaman aşımı, gönderim hatası ya da yeni nesil bitirir. */
  #sayfa(): Promise<SayfaSonu> {
    return new Promise<SayfaSonu>((coz) => {
      let bitti = false;
      const kur = () => this.#k.zamanlayici.sonra(BOSALTMA_BEKLEME_MS, () => bitir({ tur: 'zaman_asimi' }));
      const bitir = (s: SayfaSonu): void => {
        if (bitti) return;
        bitti = true;
        if (this.#sayfaBitis === bitir) this.#sayfaBitis = null;
        if (this.#sayfaUzat === uzat) this.#sayfaUzat = null;
        zaman();
        coz(s);
      };
      const uzat = (): void => {
        zaman();
        zaman = kur();
      };
      let zaman = kur();
      this.#sayfaBitis = bitir;
      this.#sayfaUzat = uzat;
      if (!this.#k.gonder({ t: 'bekleyenler', en: BOSALTMA_SAYFA })) bitir({ tur: 'gonderilemedi' });
    });
  }
}

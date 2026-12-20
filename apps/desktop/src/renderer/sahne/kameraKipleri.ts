// Kamera kipleri (plan §12.8, M12): tanıtım turu (durak durak, Esc keser) ve sinema (aktif çalışanın
// çevresinde yavaş orbit; yeni koşuda odak kayar). Kare döngüsünden çağrılır; React yok. Tur durakları başladığı kayıt
// modunun adlarını taşır: mod değişince oyuncu ve görünür kart birlikte temizlenir (astra bulgu 3).
import type { CameraControlsImpl } from '@react-three/drei/core/CameraControls.js';
import type { Dikdortgen } from '@ofis/yerlesim';
import type { SahneDenetcisi } from './denetci.js';
import { useSahneDeposu } from './depo.js';
import { turDuraklari, TurOynatici } from './mantik/tur.js';

/** Kameranın panel ve odak kaydırmasını bilen tarafı (SahneIcerigi verir). */
export interface KameraBaglami {
  /** Dikdörtgeni görünür alana yumuşak geçişle sığdırır; `kartPayi`: tur kartının altındaki alana (P3). */
  odakla(s: Dikdortgen, kartPayi?: boolean): void;
  /** Seçili ön ayara döner. */
  geriDon(): void;
  /** Sinema: panel gizli, odak kaydırması sıfır, yakın mesafe. */
  sinemaGir(): void;
}

/** Sinema orbit hızı (rad/sn) ve yakınlığı (m). */
export const SINEMA_ACI_HIZI = 0.06;
export const SINEMA_MESAFE = 26;
const ODAK_ESIGI = 0.75;

export class KameraKipleri {
  #tur: TurOynatici | null = null;
  /** Durakların kurulduğu kayıt modu. */
  #turKayit = false;
  #sonTurIstegi: number;
  #sinema = false;
  #hx = Number.NaN;
  #hz = Number.NaN;

  constructor() {
    this.#sonTurIstegi = useSahneDeposu.getState().turIstegi;
  }

  get turSuruyor(): boolean {
    return this.#tur !== null;
  }

  /**
   * Bir kare: tur/sinema kamerasını yürütür; panel/odak kaydırması `k` üzerinden.
   * Sürekli kare gerekiyorsa true.
   */
  kare(dtMs: number, d: SahneDenetcisi, c: CameraControlsImpl, k: KameraBaglami): boolean {
    const st = useSahneDeposu.getState();
    if (this.#tur && d.kayitModu !== this.#turKayit) {
      // Eski modun durakları (oda/kurum adları) yeni modda gösterilmez: tur kesilir, kart kalkar.
      this.#tur.kes();
      this.#tur = null;
      st.turDurumu(null);
      k.geriDon();
    }
    if (st.turIstegi !== this.#sonTurIstegi) {
      this.#sonTurIstegi = st.turIstegi;
      this.#tur = new TurOynatici(turDuraklari(d.yerlesim, d.adlar));
      this.#turKayit = d.kayitModu;
      this.#durak(0, k);
    } else if (this.#tur) {
      if (st.tur === null) {
        // Esc ya da düğme: tur yerinde kesilir, kamera ön ayara döner.
        this.#tur.kes();
        this.#tur = null;
        k.geriDon();
      } else {
        const yeni = this.#tur.ilerlet(dtMs);
        if (this.#tur.bitti) {
          this.#tur = null;
          st.turDurumu(null);
          k.geriDon();
        } else if (yeni !== null) this.#durak(yeni, k);
      }
    }

    if (st.sinema && !this.#sinema) {
      this.#sinema = true;
      this.#hx = Number.NaN;
      k.sinemaGir();
    } else if (!st.sinema && this.#sinema) {
      this.#sinema = false;
      k.geriDon();
    }
    if (this.#sinema) {
      const odak = d.sinemaOdagi();
      const a = d.yerlesim.sinirlar.ana;
      const x = odak?.x ?? (a.x0 + a.x1) / 2;
      const z = odak?.z ?? (a.z0 + a.z1) / 2;
      if (!(Math.hypot(x - this.#hx, z - this.#hz) < ODAK_ESIGI)) {
        this.#hx = x;
        this.#hz = z;
        void c.setTarget(x, 0.8, z, true);
      }
      void c.rotate((SINEMA_ACI_HIZI * dtMs) / 1000, 0, false);
    }
    return this.#tur !== null || this.#sinema;
  }

  #durak(i: number, k: KameraBaglami): void {
    const t = this.#tur;
    const durak = t?.duraklar[i];
    if (!t || !durak) return;
    k.odakla(durak.sinir, true);
    useSahneDeposu.getState().turDurumu({
      indeks: i, toplam: t.duraklar.length, baslik: durak.baslik, cumle: durak.cumle, kayitModu: this.#turKayit,
    });
  }
}

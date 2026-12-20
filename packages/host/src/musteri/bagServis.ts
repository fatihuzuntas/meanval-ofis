// Müşteri bağı servisi: normalizasyon, CRUD ve gösterim birleştirme (proje adı, Coolify durumu, sicil
// bitişi okuma anında eklenir, saklanmaz). Bağlar yalnız yereldir; Showcase'e yazılmaz.
import {
  MUSTERI_BAG_AZAMI, type MusteriBagEkleParams, type MusteriBagi, type MusteriBagiDurumu, type MusteriBagiGosterimi,
  type MusteriBagiHataKodu, type MusteriBagiTuru, type MusteriBagKararParams, type MusteriBaglarParams,
  type MusteriBaglarSonucu, type MusteriBagSilParams, type MusteriBagSilSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { BagDepo, type BagSatiri } from './bagDepo.js';
import { bagDegeriNormalize } from './bagDegeri.js';

export class MusteriBagiHatasi extends Error {
  constructor(readonly kod: MusteriBagiHataKodu, mesaj: string) {
    super(mesaj);
    this.name = 'MusteriBagiHatasi';
  }
}

export const GIZLI_BAGLAR: MusteriBaglarSonucu = { gizli: true, baglar: [] };
const BOS_GOSTERIM: MusteriBagiGosterimi = { ad: null, canliDurum: null, bitisGun: null };

export interface MusteriBagServisSecenekleri {
  db: Db;
  /** Müşteri yansımada var ve silinmemiş mi. */
  musteriVar: (id: string) => boolean;
  /** Okuma anında gösterim alanları (ağsız); hata boş gösterime düşer. */
  gosterim?: (tur: MusteriBagiTuru, deger: string) => MusteriBagiGosterimi;
  saat?: () => number;
  /** Bağ değişti (öneri sinyallerini yeniden değerlendirmek için). */
  degisti?: () => void;
}

export interface BagEkleSecenegi {
  durum?: MusteriBagiDurumu;
  kaynak?: string;
  kanit?: Readonly<Record<string, unknown>>;
}

export class MusteriBagServisi {
  readonly depo: BagDepo;
  readonly #sec: MusteriBagServisSecenekleri;
  readonly #saat: () => number;

  constructor(sec: MusteriBagServisSecenekleri) {
    this.#sec = sec;
    this.depo = new BagDepo(sec.db);
    this.#saat = sec.saat ?? Date.now;
  }

  baglar(p: MusteriBaglarParams): MusteriBaglarSonucu {
    return { gizli: false, baglar: this.depo.liste(p.musteriId).slice(0, MUSTERI_BAG_AZAMI).map((s) => this.gorunum(s)) };
  }

  /** Elle ekleme varsayılanı `onayli`; öneri kartı `oneri` ya da onaylı ekleyebilir. */
  ekle(p: MusteriBagEkleParams, sec: BagEkleSecenegi = {}): MusteriBagi {
    const deger = bagDegeriNormalize(p.tur, p.deger);
    if (deger === null) throw new MusteriBagiHatasi('gecersiz_bag', 'Bağ değeri geçersiz');
    if (!this.#sec.musteriVar(p.musteriId)) throw new MusteriBagiHatasi('musteri_yok', 'Müşteri yansımada yok');
    const satir = this.depo.ekle({
      musteriId: p.musteriId, tur: p.tur, deger, durum: sec.durum ?? 'onayli', kaynak: sec.kaynak ?? 'elle',
      ...(sec.kanit === undefined ? {} : { kanit: sec.kanit }),
    }, this.#saat());
    if (satir === null) throw new MusteriBagiHatasi('bag_var', 'Bu bağ zaten var');
    this.#degisti();
    return this.gorunum(satir);
  }

  karar(p: MusteriBagKararParams): MusteriBagi {
    if (this.depo.al(p.bagId) === null) throw new MusteriBagiHatasi('bag_yok', 'Bağ yok');
    const satir = this.depo.karar(p.bagId, p.karar, this.#saat());
    if (satir === null) throw new MusteriBagiHatasi('bag_yok', 'Bağ yok');
    this.#degisti();
    return this.gorunum(satir);
  }

  sil(p: MusteriBagSilParams): MusteriBagSilSonucu {
    if (!this.depo.sil(p.bagId)) throw new MusteriBagiHatasi('bag_yok', 'Bağ yok');
    this.#degisti();
    return { bagId: p.bagId };
  }

  gorunum(s: BagSatiri): MusteriBagi {
    let gosterim = BOS_GOSTERIM;
    try {
      gosterim = this.#sec.gosterim?.(s.tur, s.deger) ?? BOS_GOSTERIM;
    } catch {
      // Gösterim kaynağı okunamazsa bağ yine listelenir.
    }
    return {
      id: s.id, musteriId: s.musteri_id, tur: s.tur, deger: s.deger, durum: s.durum, kaynak: s.kaynak,
      olusturmaAt: s.olusturma_at, kararAt: s.karar_at, gosterim,
    };
  }

  #degisti(): void {
    try {
      this.#sec.degisti?.();
    } catch {
      // Bildirim hatası yazımı bozmaz.
    }
  }
}

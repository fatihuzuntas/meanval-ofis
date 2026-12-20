// Sahne yönetmeni (plan §12.6): karakter başına sunum kuyruğu, balon en az 1,2 sn, hızlı ardışık
// olayların birleşmesi, GM teslim kapısı (varış ya da en geç 6 sn) ve yalnız yönetmen saatine hız çarpanı.
import type { Olay } from '@ofis/contracts';
import type { Efekt, KarakterIstegi, ModelCiktisi, YuruHedefi } from './cikti.js';
import type { Gosterim } from './gorsel.js';
import type { SahneModeli } from './model.js';

export const BALON_EN_AZ_MS = 1200;
export const TESLIM_KAPISI_EN_GEC_MS = 6000;
export const VARSAYILAN_YURUME_MS = 4000;

export type YurumeSuresi = (karakterId: string, hedef: YuruHedefi) => number;

export interface YonetmenSecenekleri {
  /** x1 ya da x8 (demo/yeniden oynatım); yalnız yönetmen saatine uygulanır. */
  readonly hizCarpani?: number;
  /** Yerleşimden yol süresi (ms); verilmezse sabit varsayılan. */
  readonly yurumeSuresi?: YurumeSuresi;
}

interface Kalem {
  readonly gosterim: Gosterim;
  readonly balonMs: number | undefined;
  readonly sureMs: number | undefined;
  readonly sonra: Gosterim | undefined;
  readonly yuruyus: YuruHedefi | undefined;
  readonly donus: boolean;
}

interface Sahne {
  aktif: Gosterim;
  kalem: Kalem | null;
  baslangic: number;
  /** Kuyrukta bekleyen tek kalem: yeni gelen eskisinin yerine geçer (birleştirme). */
  bekleyen: Kalem | null;
  birlesen: number;
  /** Teslim kapısı: bu saate dek hedef karakterin yeni görseli başlamaz. */
  kapiAcilis: number;
}

export interface ZamanliEfekt {
  readonly saat: number;
  readonly efekt: Efekt;
}

export class SahneYonetmeni {
  readonly #model: SahneModeli;
  readonly #yurume: YurumeSuresi;
  readonly #sahneler = new Map<string, Sahne>();
  readonly #efektler: ZamanliEfekt[] = [];
  #saat = 0;
  #carpan: number;

  constructor(model: SahneModeli, s: YonetmenSecenekleri = {}) {
    this.#model = model;
    this.#carpan = s.hizCarpani ?? 1;
    this.#yurume = s.yurumeSuresi ?? (() => VARSAYILAN_YURUME_MS);
    for (const id of model.karakterIdleri()) {
      this.#sahneler.set(id, { aktif: model.baslangic(id), kalem: null, baslangic: 0, bekleyen: null, birlesen: 0, kapiAcilis: 0 });
    }
  }

  /** Sahne saati (ms). */
  get saat(): number {
    return this.#saat;
  }

  get hizCarpani(): number {
    return this.#carpan;
  }

  hizAyarla(carpan: number): void {
    if (!(carpan > 0)) throw new Error('Hız çarpanı pozitif olmalı');
    this.#carpan = carpan;
  }

  /** `gecmis`: yeniden abonelikte geri okunan olay; durum kurulur, animasyon oynatılmaz (canlı tur bulgu 21). */
  gonder(olay: Olay, gecmis = false): void {
    for (const c of this.#model.uygula(olay)) {
      if (gecmis) this.#sessiz(c);
      else this.#isle(c);
    }
    this.#adim();
  }

  /** Gerçek zamanda ilerletir: sahne saati `dt × hız çarpanı` kadar ilerler. */
  ilerlet(gercekMs: number): void {
    this.ilerletSahne(gercekMs * this.#carpan);
  }

  /** Sahne saatinde ilerletir (demo oynatıcı olay anına tam oturmak için kullanır). */
  ilerletSahne(sahneMs: number): void {
    if (sahneMs < 0) throw new Error('Saat geri alınamaz');
    this.#saat += sahneMs;
    this.#adim();
  }

  /** Renderer GM'in teslim noktasına vardığını bildirir: hedefin kapısı hemen açılır. */
  gmVardi(hedefId: string): void {
    const s = this.#sahneler.get(hedefId);
    if (s) s.kapiAcilis = Math.min(s.kapiAcilis, this.#saat);
    this.#adim();
  }

  karakter(id: string): Gosterim | undefined {
    return this.#sahneler.get(id)?.aktif;
  }

  /** Tüm karakterlerin anlık görünümü (çizilmeyenler `konum: gizli`). */
  goruntu(): ReadonlyMap<string, Gosterim> {
    return new Map([...this.#sahneler].map(([id, s]) => [id, s.aktif]));
  }

  birlesenSayisi(id: string): number {
    return this.#sahneler.get(id)?.birlesen ?? 0;
  }

  /** Biriken efektleri verir ve boşaltır. */
  efektleriAl(): ZamanliEfekt[] {
    return this.#efektler.splice(0);
  }

  #isle(c: ModelCiktisi): void {
    if (c.tur === 'efekt') {
      this.#efektler.push({ saat: this.#saat, efekt: c.efekt });
      return;
    }
    if (c.tur === 'teslim') {
      const sure = Math.min(this.#yurume(c.gmId, { tur: 'teslim', calisanId: c.hedefId }), TESLIM_KAPISI_EN_GEC_MS);
      const s = this.#sahneler.get(c.hedefId);
      if (s) s.kapiAcilis = Math.max(s.kapiAcilis, this.#saat + sure);
      return;
    }
    this.#kuyruga(c);
  }

  /**
   * Geçmiş çıktı: karakter son hâline doğrudan geçer (kısa ömürlü balon yok); yürüyüş süresiz efekt olur
   * (yalnız yeniden yerleşim tetikler). Teslim kapısı, ışık izi ve artefakt önizlemesi oynatılmaz.
   */
  #sessiz(c: ModelCiktisi): void {
    if (c.tur === 'efekt') {
      if (c.efekt.tur !== 'isik-izi' && c.efekt.tur !== 'artefakt') this.#efektler.push({ saat: this.#saat, efekt: c.efekt });
      return;
    }
    if (c.tur === 'teslim') return;
    const s = this.#sahneler.get(c.karakterId);
    if (!s) return;
    const son = c.sonra ?? (c.balonMs === undefined ? c.gosterim : { ...c.gosterim, balon: null });
    if (c.yuruyus !== undefined) {
      this.#efektler.push({ saat: this.#saat, efekt: { tur: 'yuru', karakterId: c.karakterId, hedef: c.yuruyus, sureMs: 0, donus: c.donus === true } });
    }
    s.aktif = son;
    s.kalem = null;
    s.bekleyen = null;
    s.baslangic = this.#saat;
  }

  #kuyruga(c: KarakterIstegi): void {
    const s = this.#sahneler.get(c.karakterId);
    if (!s) return;
    const kalem: Kalem = {
      gosterim: c.gosterim, balonMs: c.balonMs, sureMs: c.sureMs, sonra: c.sonra, yuruyus: c.yuruyus, donus: c.donus === true,
    };
    if (s.bekleyen !== null) s.birlesen++;
    s.bekleyen = kalem;
  }

  #adim(): void {
    for (const [id, s] of this.#sahneler) this.#sahneAdimi(id, s);
  }

  #sahneAdimi(id: string, s: Sahne): void {
    // Birkaç geçiş aynı adımda gerçekleşebilir (ör. süre doldu → bekleyen başladı).
    for (let tur = 0; tur < 4; tur++) {
      const gecen = this.#saat - s.baslangic;
      const balonVar = s.aktif.balon !== null;
      const enAzDoldu = !balonVar || gecen >= BALON_EN_AZ_MS;
      if (s.bekleyen !== null && enAzDoldu && this.#saat >= s.kapiAcilis) {
        this.#baslat(id, s, s.bekleyen, this.#saat);
        s.bekleyen = null;
        continue;
      }
      const k = s.kalem;
      if (k?.sureMs !== undefined && gecen >= k.sureMs && k.sonra !== undefined && enAzDoldu) {
        const bitis = s.baslangic + k.sureMs;
        s.aktif = k.sonra;
        s.kalem = null;
        s.baslangic = bitis;
        continue;
      }
      if (k?.balonMs !== undefined && balonVar && gecen >= Math.max(k.balonMs, BALON_EN_AZ_MS)) {
        s.aktif = { ...s.aktif, balon: null };
      }
      return;
    }
  }

  #baslat(id: string, s: Sahne, k: Kalem, saat: number): void {
    let sureMs = k.sureMs;
    if (k.yuruyus !== undefined) {
      const tek = Math.max(0, this.#yurume(id, k.yuruyus));
      const yuru = k.donus ? 2 * Math.min(tek, TESLIM_KAPISI_EN_GEC_MS) : tek;
      sureMs = Math.max(sureMs ?? 0, yuru, BALON_EN_AZ_MS);
      this.#efektler.push({ saat, efekt: { tur: 'yuru', karakterId: id, hedef: k.yuruyus, sureMs: yuru, donus: k.donus } });
    }
    s.aktif = k.gosterim;
    s.kalem = { ...k, sureMs };
    s.baslangic = saat;
  }
}

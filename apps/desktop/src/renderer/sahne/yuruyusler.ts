// Süren yürüyüşler (plan §12.2 navGraph, §12.6 teslim kapısı): yol yalnız navGraph kenarlarından,
// konum sahne saatinden; GM teslim noktasına varınca yönetmene bildirilir. Three'siz.
import type { Efekt, ProjeYasami } from '@ofis/sahne-model';
import { komsulukKur } from '@ofis/yerlesim';
import type { Nokta, Yerlesim } from '@ofis/yerlesim';
import { gidisDonusOrani, yerlesmeYolu, yolNoktasi, yuruyusYolu } from './mantik/yol.js';
import type { YolKonumu } from './mantik/yol.js';

interface Yuruyus {
  readonly noktalar: readonly Nokta[];
  readonly baslangic: number;
  readonly sure: number;
  readonly donus: boolean;
  /** GM teslimi: varışta yönetmene bildirilecek hedef. */
  readonly teslimHedefi: string | null;
  /** Yaşam döngüsü yürüyüşü: bitince yerleşim yeniden hesaplanır. */
  readonly yasam: boolean;
  /** Taşınma 2. aşama (bölge girişinden koltuğa/kanepesine): kutu pozu korunur. */
  readonly kutu: boolean;
  varildi: boolean;
}

export interface YuruyusKonumu extends YolKonumu {
  /** Gidip dönen yürüyüşte dönüş yarısı (bakış ters). */
  readonly donuyor: boolean;
  readonly kutu: boolean;
}

export class Yuruyusler {
  readonly #harita = new Map<string, Yuruyus>();
  /** Bölge girişine yürüyen karakterler: yeni yerleşim kurulunca koltuk/kanepelerine yürür (M7). */
  readonly #oturmaBekleyen = new Map<string, Exclude<ProjeYasami, 'arsiv'>>();

  get sayi(): number {
    return this.#harita.size;
  }

  /** Taşınma ya da arşiv yürüyüşü sürüyor mu (yerleşim yenilemesi bunu bekler). */
  get yasamVar(): boolean {
    for (const w of this.#harita.values()) if (w.yasam) return true;
    return false;
  }

  has(id: string): boolean {
    return this.#harita.has(id);
  }

  noktalar(id: string): readonly Nokta[] | undefined {
    return this.#harita.get(id)?.noktalar;
  }

  temizle(): void {
    this.#harita.clear();
    this.#oturmaBekleyen.clear();
  }

  /** `yuru` efekti: yol hedef yerleşimin navGraph'ından; yol yoksa yürüyüş başlamaz. */
  ekle(y: Yerlesim, saat: number, e: Extract<Efekt, { tur: 'yuru' }>): void {
    if (e.hedef.tur === 'yer' && e.hedef.yasam !== 'arsiv') this.#oturmaBekleyen.set(e.karakterId, e.hedef.yasam);
    else if (e.hedef.tur === 'arsiv-kapisi') this.#oturmaBekleyen.delete(e.karakterId);
    const noktalar = yuruyusYolu(y, e.karakterId, e.hedef, komsulukKur(y.navGraph));
    if (!noktalar || e.sureMs <= 0) return;
    this.#harita.set(e.karakterId, {
      noktalar, baslangic: saat, sure: e.sureMs, donus: e.donus,
      teslimHedefi: e.hedef.tur === 'teslim' ? e.hedef.calisanId : null,
      yasam: e.hedef.tur === 'yer' || e.hedef.tur === 'arsiv-kapisi', kutu: false, varildi: false,
    });
  }

  /** Yeni yerleşim kurulunca taşınan karakterleri bölge girişinden koltuğuna/kanepesine yürütür (M7). */
  oturmalariBaslat(y: Yerlesim, saat: number): void {
    if (this.#oturmaBekleyen.size === 0) return;
    const komsuluk = komsulukKur(y.navGraph);
    for (const [id, yasam] of this.#oturmaBekleyen) {
      const yol = yerlesmeYolu(y, id, yasam, komsuluk);
      if (!yol) continue;
      this.#harita.set(id, {
        noktalar: yol.noktalar, baslangic: saat, sure: yol.sureMs, donus: false,
        teslimHedefi: null, yasam: false, kutu: true, varildi: false,
      });
    }
    this.#oturmaBekleyen.clear();
  }

  /** Biten yürüyüşleri düşürür; GM varışında `vardi(hedefId)` bir kez çağrılır. */
  ilerlet(saat: number, vardi: (hedefId: string) => void): void {
    for (const [id, w] of this.#harita) {
      const oran = (saat - w.baslangic) / w.sure;
      if (w.teslimHedefi !== null && !w.varildi && oran >= (w.donus ? 0.5 : 1)) {
        w.varildi = true;
        vardi(w.teslimHedefi);
      }
      if (oran >= 1) this.#harita.delete(id);
    }
  }

  /** Yürüyen karakterin anlık konumu; yürümüyorsa undefined. */
  konum(id: string, saat: number): YuruyusKonumu | undefined {
    const w = this.#harita.get(id);
    if (!w) return undefined;
    const oran = Math.min(1, (saat - w.baslangic) / w.sure);
    const d = w.donus ? gidisDonusOrani(oran) : { ileri: oran, donuyor: false };
    const p = yolNoktasi(w.noktalar, d.ileri);
    return { x: p.x, z: p.z, yon: p.yon + (d.donuyor ? Math.PI : 0), donuyor: d.donuyor, kutu: w.kutu };
  }
}

// Demo oynatıcı (plan §12.10): JSONL betiğini yönetmen saatinde oynatır; sağlayıcı çağrısı yok, 0 token.
import { OlaySemasi, kosuOlayTuruMu } from '@ofis/contracts';
import type { Olay } from '@ofis/contracts';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import type { LayoutGirdisi, Yerlesim } from '@ofis/yerlesim';
import type { ProjeYasami } from './cikti.js';
import { SahneModeli } from './model.js';
import { SahneYonetmeni } from './yonetmen.js';
import { yerlesimdenYurumeSuresi } from './yuruyus.js';

export interface DemoSatiri {
  /** Betik başından saniye. */
  readonly t: number;
  readonly olay: Olay;
  readonly not?: string;
}

export class DemoBetigiHatasi extends Error {
  constructor(readonly satir: number, mesaj: string) {
    super(`Demo betiği satır ${satir}: ${mesaj}`);
    this.name = 'DemoBetigiHatasi';
  }
}

/** JSONL'u doğrular: artan `t`, sözleşmeye uyan olay, yalnız `demo` sağlayıcısı, `usage` yok. */
export function demoBetigiCoz(metin: string): DemoSatiri[] {
  const satirlar: DemoSatiri[] = [];
  let oncekiT = 0;
  for (const [i, ham] of metin.split('\n').entries()) {
    const no = i + 1;
    if (ham.trim() === '') continue;
    let veri: unknown;
    try {
      veri = JSON.parse(ham);
    } catch {
      throw new DemoBetigiHatasi(no, 'geçersiz JSON');
    }
    if (typeof veri !== 'object' || veri === null) throw new DemoBetigiHatasi(no, 'nesne bekleniyor');
    const kayit = veri as Record<string, unknown>;
    const t = kayit['t'];
    if (typeof t !== 'number' || !Number.isFinite(t) || t < oncekiT) throw new DemoBetigiHatasi(no, '`t` sayı ve artan olmalı');
    const sonuc = OlaySemasi.safeParse(kayit['olay']);
    if (!sonuc.success) throw new DemoBetigiHatasi(no, `olay sözleşmeye uymuyor: ${sonuc.error.issues[0]?.message ?? ''}`);
    const olay = sonuc.data;
    if (olay.type === 'usage') throw new DemoBetigiHatasi(no, 'demo token kullanımı taşıyamaz');
    if (kosuOlayTuruMu(olay.type) && 'provider' in olay && olay.provider !== 'demo') {
      throw new DemoBetigiHatasi(no, 'demo yalnız `demo` sağlayıcısıyla oynar');
    }
    const not = kayit['not'];
    satirlar.push(typeof not === 'string' ? { t, olay, not } : { t, olay });
    oncekiT = t;
  }
  return satirlar;
}

export class DemoOynatici {
  readonly #satirlar: readonly DemoSatiri[];
  readonly #yonetmen: SahneYonetmeni;
  readonly #baslangic: number;
  #i = 0;

  constructor(satirlar: readonly DemoSatiri[], yonetmen: SahneYonetmeni) {
    this.#satirlar = satirlar;
    this.#yonetmen = yonetmen;
    this.#baslangic = yonetmen.saat;
  }

  get bitti(): boolean {
    return this.#i >= this.#satirlar.length;
  }

  /** Betiğin sahne saatindeki süresi (son olayın anı). */
  get sureMs(): number {
    return (this.#satirlar.at(-1)?.t ?? 0) * 1000;
  }

  /** Gerçek zamanda ilerletir; zamanı gelen olaylar tam anında yönetmene verilir. Gönderilen sayıyı döner. */
  ilerlet(gercekMs: number): number {
    let kalan = gercekMs * this.#yonetmen.hizCarpani;
    let gonderilen = 0;
    while (this.#i < this.#satirlar.length) {
      const s = this.#satirlar[this.#i];
      if (!s) break;
      const fark = this.#baslangic + s.t * 1000 - this.#yonetmen.saat;
      if (fark > kalan) break;
      if (fark > 0) {
        this.#yonetmen.ilerletSahne(fark);
        kalan -= fark;
      }
      this.#yonetmen.gonder(s.olay);
      this.#i++;
      gonderilen++;
    }
    if (kalan > 0) this.#yonetmen.ilerletSahne(kalan);
    return gonderilen;
  }
}

export interface DemoSahnesi {
  readonly yerlesim: Yerlesim;
  readonly model: SahneModeli;
  readonly yonetmen: SahneYonetmeni;
  readonly oynatici: DemoOynatici;
}

/** Layout girdisinden model seçenekleri: GM `yonetim` türündeki çalışan; yerel projeler sorumlu karakterdir. */
export function modelGirdisi(g: LayoutGirdisi): { gmId: string; calisanlar: string[]; projeler: Array<{ id: string; durum: ProjeYasami }> } {
  const gm = g.calisanlar.find((c) => c.tur === 'yonetim');
  if (!gm) throw new Error('Yönetim türünde çalışan (GM) yok');
  return {
    gmId: gm.id,
    calisanlar: g.calisanlar.filter((c) => c.id !== gm.id).map((c) => c.id),
    projeler: g.projeler.flatMap((p) => (p.uzak === true || p.durum === 'haric' ? [] : [{ id: p.id, durum: p.durum }])),
  };
}

/** Önerilen ofiste (plan §15) demo sahnesi kurar. */
export function demoSahnesiKur(
  jsonl: string,
  s: { readonly hizCarpani?: number; readonly kayitModu?: boolean; readonly saatDilimi?: string } = {},
): DemoSahnesi {
  const girdi = onerilenOfis();
  const yerlesim = layout(girdi.kurumlar, girdi.odalar, girdi.calisanlar, girdi.projeler, { kayitModu: s.kayitModu });
  const model = new SahneModeli({ ...modelGirdisi(girdi), kayitModu: s.kayitModu, saatDilimi: s.saatDilimi });
  const yonetmen = new SahneYonetmeni(model, { hizCarpani: s.hizCarpani ?? 1, yurumeSuresi: yerlesimdenYurumeSuresi(yerlesim) });
  return { yerlesim, model, yonetmen, oynatici: new DemoOynatici(demoBetigiCoz(jsonl), yonetmen) };
}

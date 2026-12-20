// Tek DOM etiket katmanı (plan §12.5): sabit 40 düğümlük havuz; plan değişince metin, her karede
// yalnız `transform: translate3d` yazılır. React yeniden çizimi yok; metin `textContent` ile.
import { Vector3 } from 'three';
import type { Camera } from 'three';
import type { Etiket, EtiketHedefi } from '../mantik/etiket.js';
import { BUTCE } from '../mantik/sabitler.js';

interface Yuva {
  readonly kok: HTMLDivElement;
  /** Artefakt küçük resmi (M4 kabul 4): prosedürel; dosya içeriği okunmaz. */
  readonly onizleme: HTMLSpanElement;
  readonly nokta: HTMLSpanElement;
  readonly ad: HTMLSpanElement;
  readonly rozet: HTMLSpanElement;
  readonly alt: HTMLDivElement;
  etiket: Etiket | null;
  sonX: number;
  sonY: number;
  gorunur: boolean;
  /** Hap genişliği (px); metin değişince NaN, görünür karede ölçülür (0 ise yeniden). */
  genislik: number;
}

const v = new Vector3();
const KENAR_PAYI = 4;

/** Hap merkezi kap içinde kalır (canlı 6 H: "Arşiv — boş" kenarda kesiliyordu); kaptan genişse ortalanır. */
export function kenaraSikistir(x: number, hap: number, alan: number): number {
  const yari = hap / 2 + KENAR_PAYI;
  if (hap <= 0) return x;
  if (2 * yari >= alan) return Math.round(alan / 2);
  return Math.min(Math.max(x, Math.ceil(yari)), Math.floor(alan - yari));
}

function yazi(el: HTMLElement, metin: string | null): void {
  const m = metin ?? '';
  if (el.textContent !== m) el.textContent = m;
  el.hidden = metin === null;
}

export class EtiketKatmani {
  readonly #yuvalar: Yuva[] = [];
  readonly #anahtarYuva = new Map<string, Yuva>();

  constructor(kap: HTMLElement, boyut: number = BUTCE.domEtiket) {
    for (let i = 0; i < Math.min(boyut, BUTCE.domEtiket); i++) {
      const kok = document.createElement('div');
      kok.className = 'sahne-hap';
      kok.hidden = true;
      const ust = document.createElement('div');
      ust.className = 'sahne-hap-ust';
      const onizleme = document.createElement('span');
      onizleme.className = 'sahne-onizleme';
      onizleme.hidden = true;
      const nokta = document.createElement('span');
      nokta.className = 'sahne-nokta';
      const ad = document.createElement('span');
      ad.className = 'sahne-ad';
      const rozet = document.createElement('span');
      rozet.className = 'sahne-rozet';
      const alt = document.createElement('div');
      alt.className = 'sahne-hap-alt';
      ust.append(onizleme, nokta, ad, rozet);
      kok.append(ust, alt);
      kap.append(kok);
      this.#yuvalar.push({ kok, onizleme, nokta, ad, rozet, alt, etiket: null, sonX: NaN, sonY: NaN, gorunur: false, genislik: NaN });
    }
  }

  /** Kullanımdaki DOM hapı sayısı (ölçüm). */
  get kullanilan(): number {
    let n = 0;
    for (const y of this.#yuvalar) if (y.etiket !== null && y.gorunur) n++;
    return n;
  }

  get kapasite(): number {
    return this.#yuvalar.length;
  }

  /** Yeni planı yuvalara dağıtır; aynı anahtar aynı yuvada kalır (titreme ve DOM yazımı az). */
  planUygula(plan: readonly Etiket[]): void {
    const yeni = new Map(plan.slice(0, this.#yuvalar.length).map((e) => [e.anahtar, e] as const));
    for (const [anahtar, yuva] of this.#anahtarYuva) {
      if (yeni.has(anahtar)) continue;
      this.#anahtarYuva.delete(anahtar);
      this.#bosalt(yuva);
    }
    const bos = this.#yuvalar.filter((y) => y.etiket === null);
    for (const e of yeni.values()) {
      const yuva = this.#anahtarYuva.get(e.anahtar) ?? bos.shift();
      if (!yuva) break;
      this.#anahtarYuva.set(e.anahtar, yuva);
      if (yuva.etiket !== e) this.#yaz(yuva, e);
    }
  }

  /** Serbest yuva metinsiz kalır: kayıt moduna geçişte eski ad gizli düğümde bile durmaz (canlı tur bulgu 8). */
  #bosalt(y: Yuva): void {
    y.etiket = null;
    y.kok.hidden = true;
    y.gorunur = false;
    yazi(y.ad, null);
    yazi(y.rozet, null);
    yazi(y.alt, null);
    y.onizleme.hidden = true;
    delete y.kok.dataset['tur'];
  }

  #yaz(y: Yuva, e: Etiket): void {
    const onceki = y.etiket;
    y.etiket = e;
    y.genislik = NaN;
    if (onceki?.tur !== e.tur) y.kok.dataset['tur'] = e.tur;
    y.kok.classList.toggle('soluk', e.soluk);
    yazi(y.ad, e.ana);
    yazi(y.rozet, e.rozet);
    yazi(y.alt, e.ikinci);
    const ton = e.onizleme ?? null;
    y.onizleme.hidden = ton === null;
    if (ton !== null) {
      const h = Math.round(((ton % 360) + 360) % 360);
      const arka = `linear-gradient(135deg, hsl(${h} 70% 62%), hsl(${(h + 50) % 360} 60% 34%))`;
      if (y.onizleme.style.background !== arka) y.onizleme.style.background = arka;
    }
    y.nokta.hidden = e.nokta === null;
    if (e.nokta !== null && y.nokta.style.background !== e.nokta) y.nokta.style.background = e.nokta;
  }

  /** Kamera denetiminden sonra çağrılır (useFrame önceliği 1): ekran konumlarını yazar. */
  yansit(kamera: Camera, genislik: number, yukseklik: number, nokta: (h: EtiketHedefi) => Vector3 | undefined): void {
    for (const y of this.#yuvalar) {
      const e = y.etiket;
      if (e === null) continue;
      const n = nokta(e.hedef);
      let gorunur = false;
      if (n) {
        v.copy(n).project(kamera);
        gorunur = v.z < 1 && v.x > -1.15 && v.x < 1.15 && v.y > -1.15 && v.y < 1.15;
        if (gorunur) {
          if (y.kok.hidden) {
            y.gorunur = true;
            y.kok.hidden = false;
          }
          if (!(y.genislik > 0)) y.genislik = y.kok.offsetWidth;
          const x = kenaraSikistir(Math.round((v.x * 0.5 + 0.5) * genislik + (e.kaydirX ?? 0)), y.genislik, genislik);
          const yy = Math.round((-v.y * 0.5 + 0.5) * yukseklik + (e.kaydir ?? 0));
          if (x !== y.sonX || yy !== y.sonY) {
            y.kok.style.transform = `translate3d(${x}px, ${yy}px, 0) translate(-50%, -100%)`;
            y.sonX = x;
            y.sonY = yy;
          }
        }
      }
      if (gorunur !== y.gorunur) {
        y.gorunur = gorunur;
        y.kok.hidden = !gorunur;
      }
    }
  }

  birak(): void {
    for (const y of this.#yuvalar) y.kok.remove();
    this.#yuvalar.length = 0;
    this.#anahtarYuva.clear();
  }
}

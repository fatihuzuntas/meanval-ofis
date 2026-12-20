// Kraker'i sahneye yerleştirir (30 Kas 2026): saf durum makinesi (mantik/kedi.ts) + tek mesh'lik görünüm (kur/kedi.ts)
// + "Kraker" ipucu hapı. Sahne kabında kalıcıdır: yerleşim yeniden kurulsa da kedi sürer, yalnız yol değişince minderine
// döner. Karakterlerin mantığına, yürüyüşlerine ya da yol bulmasına dokunmaz; kare yalnız yürürken istenir.
// Denetçi yalnız `kedi: true` ile kurar (SahneIcerigi; başsız testlerde yok). `azalt` ortam jestlerinden gelir:
// SahneIcerigi azaltılmış harekette kapatır, kedi minderinde uyur. Süreler monoton saatle; duvar saati yalnız gece için.
// Hap canlı çapalıdır: denetçinin baş noktaları haritasında `KEDI_ID` her karede kedinin üstüne yazılır.
import { Vector3 } from 'three';
import type { Group } from 'three';
import type { Yerlesim } from '@ofis/yerlesim';
import { MINDER_Y, kediBirak, kediKur } from './kur/kedi.js';
import type { KediGorunumu, KediPozu } from './kur/kedi.js';
import type { NoktaEki } from './mantik/etiket.js';
import { KediBeyni } from './mantik/kedi.js';
import type { KediAni } from './mantik/kedi.js';

export const KEDI_ADI = 'Kraker';
/** Baş noktaları haritasındaki anahtar (karakter kimlikleriyle çakışmaz). */
export const KEDI_ID = 'ofis:kedi';
/** Kayıt modunda ad yerine genel sözcük. */
export const KEDI_GENEL_AD = 'Kedi';
const ETIKET_Y = 0.75;
/** Saniyedeki adım karesi değişimi. */
const ADIM_HZ = 6;

function poz(a: KediAni): KediPozu {
  if (a.durum === 'uyuyor') return 'uyuyor';
  if (a.durum === 'oturuyor') return 'oturuyor';
  return Math.floor(a.evre * ADIM_HZ) % 2 === 0 ? 'adimA' : 'adimB';
}

/** Yerel saat (0–24, kesirli). */
function yerelSaat(ms: number): number {
  const t = new Date(ms);
  return t.getHours() + t.getMinutes() / 60;
}

export class KediCizici {
  readonly #beyin: KediBeyni;
  readonly #gorunum: KediGorunumu = kediKur();
  readonly #saat: () => number;
  readonly #monoton: () => number;
  readonly #bas = new Vector3();
  #etiketler: readonly NoktaEki[] = [];
  aktif = false;

  /** `saat`: duvar saati (ms, gece denetimi); `monoton`: geri atlamayan saat (ms, süreler). Testler verir. */
  constructor(kok: Group, saat: () => number = Date.now, monoton: () => number = () => performance.now(), tohum = Date.now() >>> 0) {
    this.#saat = saat;
    this.#monoton = monoton;
    this.#beyin = new KediBeyni(tohum);
    this.#gorunum.grup.visible = false;
    kok.add(this.#gorunum.grup);
  }

  /**
   * `y`: çizilen yerleşim (geçişte ara yerleşim; kedi sahnenin geri kalanıyla aynı geometride). Etiket metni
   * değiştiyse true. `azalt`: azaltılmış hareket. `noktalar`: denetçinin baş noktaları (hap çapası).
   */
  yerlestir(y: Yerlesim, kayitModu: boolean, azalt: boolean, noktalar: Map<string, Vector3>): boolean {
    const simdi = this.#monoton();
    this.#beyin.yerlesimAyarla(y, simdi);
    const a = this.#beyin.adim(simdi, yerelSaat(this.#saat()), azalt);
    const g = this.#gorunum;
    this.aktif = this.#beyin.aktif;
    const onceki = this.#etiketler[0]?.metin;
    g.grup.visible = a !== null;
    if (!a) {
      noktalar.delete(KEDI_ID);
      this.#etiketler = [];
      return onceki !== undefined;
    }
    const yatak = this.#beyin.yerler?.yatak.nokta;
    if (yatak) g.minder.position.set(yatak.x, 0, yatak.z);
    const p = poz(a);
    if (g.kedi.geometry !== g.pozlar[p]) g.kedi.geometry = g.pozlar[p];
    // Yürürken hafif sekme.
    const sekme = a.durum === 'yuruyor' ? Math.abs(Math.sin(a.evre * ADIM_HZ * Math.PI)) * 0.015 : 0;
    g.kedi.position.set(a.x, (a.minderde ? MINDER_Y : 0) + sekme, a.z);
    g.kedi.rotation.y = a.yon;
    const ad = kayitModu ? KEDI_GENEL_AD : KEDI_ADI;
    const metin = a.durum === 'uyuyor' ? `${ad} 💤` : ad;
    noktalar.set(KEDI_ID, this.#bas.set(a.x, ETIKET_Y, a.z));
    this.#etiketler = [{ anahtar: 'kedi', tur: 'ipucu', metin, canli: KEDI_ID, x: a.x, y: ETIKET_Y, z: a.z }];
    return metin !== onceki;
  }

  ekler(): readonly NoktaEki[] { return this.#etiketler; }

  birak(): void {
    kediBirak(this.#gorunum);
  }
}

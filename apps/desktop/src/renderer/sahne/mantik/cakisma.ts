// Ekran uzayında etiket çakışması (plan §12.5): plan üretildikten sonra kamera izdüşümüyle hap kutuları
// tahmin edilir; öncelik sırasıyla (çalışan > uygulama/çıktı > yürüyen/toplu > boştaki çalışan > oda) yerleşir.
// Çakışan önce kısalır (ikinci satır düşer, ad kısalır), yine sığmazsa gizlenir. Odak dışı odada birbirine
// binen çalışan hapları tek bir toplu oda hapına iner. Yalnız çıkarır/birleştirir: ≤ 40 DOM bütçesi korunur.
// Three'siz ve DOM okumasız (genişlik metinden tahmin); saf.
import type { Dikdortgen, Yerlesim } from '@ofis/yerlesim';
import type { Etiket, EtiketTuru } from './etiket.js';
import { kisaAd, odaHapNoktasi } from './etiket.js';

export interface EkranNoktasi {
  /** Hap çapası: alt orta (px). */
  readonly x: number;
  readonly y: number;
}

export interface Kutu {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface CakismaBaglami {
  /** Etiket hedefinin ekran noktası; ekran dışı/arkada ise null (yerleşime katılmaz). */
  readonly ekran: (e: Etiket) => EkranNoktasi | null;
  /** Kameranın baktığı oda: burada çalışanlar tek tek kalır. */
  readonly odakOda: string | null;
  /** Toplu hap için oda adı (kayıt modunda kurum odası null) ve kapı üstü noktası. */
  readonly oda: (odaId: string) => { readonly ad: string | null; readonly x: number; readonly y: number; readonly z: number } | null;
  /**
   * Binanın ekrandaki sınır kutusu (dış duvarlar). Verilirse hap önce bu kutunun içine itilerek yerleşir (uzak üst
   * görünümde dış duvarın dışına taşmaz); içeri sığmıyorsa sınırsız yerleşir.
   */
  readonly sinir?: Kutu | null;
}

const VARSAYILAN_ONCELIK: Readonly<Record<EtiketTuru, number>> = {
  karakter: 3, uygulama: 1, ipucu: 1, artefakt: 1, kanat: 2, bolge: 2, toplu: 2, oda: 5,
};
const KISA_AD = 9;
/** Çakışan hap önce yukarı, son çare aşağı kaydırılarak denenir (px); oda hapı yerinde kalır. */
const KAYDIRMALAR: readonly number[] = [0, -22, -44, 22, 44];
const PAY = 2;
const EN_GENIS = 260;

/** Yazı tipine göre kaba karakter genişliği (px): sahne.css ile uyumlu, biraz cömert. */
const HARF: Readonly<Record<EtiketTuru, number>> = {
  karakter: 6.3, uygulama: 6.3, ipucu: 6.3, artefakt: 6.3, kanat: 7.2, bolge: 7.2, toplu: 6.6, oda: 5.8,
};

/** Hap boyutu tahmini (genişlik, yükseklik) — sahne.css'teki dolgu, nokta ve rozetle. */
export function hapOlcusu(e: Etiket): { readonly w: number; readonly h: number } {
  const harf = HARF[e.tur];
  const ust = 18 + (e.nokta !== null ? 12 : 0) + (e.onizleme != null ? 30 : 0) + e.ana.length * harf
    + (e.rozet !== null ? 14 + e.rozet.length * 5.8 : 0);
  const alt = e.ikinci !== null ? 18 + e.ikinci.length * 5.7 : 0;
  const w = Math.min(EN_GENIS, Math.max(ust, alt));
  const satir = e.tur === 'kanat' || e.tur === 'bolge' ? 24 : e.tur === 'oda' ? 17 : 19;
  const h = Math.max(satir + (e.ikinci !== null ? 14 : 0), e.onizleme != null ? 34 : 0);
  return { w, h };
}

export function kutuHesapla(n: EkranNoktasi, e: Etiket): Kutu {
  const { w, h } = hapOlcusu(e);
  const y = n.y + (e.kaydir ?? 0);
  const x = n.x + (e.kaydirX ?? 0);
  return { x0: x - w / 2 - PAY, y0: y - h - PAY, x1: x + w / 2 + PAY, y1: y + PAY };
}

export function kesisir(a: Kutu, b: Kutu): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Kutuyu sınırın içine iten en küçük kaydırma (px); kutu sınırdan büyükse null. */
export function iceriIt(k: Kutu, s: Kutu): { readonly dx: number; readonly dy: number } | null {
  if (k.x1 - k.x0 > s.x1 - s.x0 || k.y1 - k.y0 > s.y1 - s.y0) return null;
  const dx = k.x0 < s.x0 ? s.x0 - k.x0 : k.x1 > s.x1 ? s.x1 - k.x1 : 0;
  const dy = k.y0 < s.y0 ? s.y0 - k.y0 : k.y1 > s.y1 ? s.y1 - k.y1 : 0;
  return { dx, dy };
}

/** Dış duvarın tepe yüksekliği (m): bina sınır kutusu zemin ve duvar tepesi köşelerinden. */
const DUVAR_TEPE = 2.6;

/** Binanın ekran sınır kutusu: dış köşelerin izdüşümü; köşelerden biri kameranın arkasındaysa null (sınır yok). */
export function binaSiniri(y: Yerlesim, izdus: (x: number, y: number, z: number) => EkranNoktasi | null): Kutu | null {
  const a = y.sinirlar.ana;
  const l: EkranNoktasi[] = [];
  for (const x of [a.x0, a.x1]) for (const z of [a.z0, a.z1]) for (const h of [0, DUVAR_TEPE]) {
    const n = izdus(x, h, z);
    if (!n) return null;
    l.push(n);
  }
  const xs = l.map((n) => n.x);
  const ys = l.map((n) => n.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Toplu hap için oda adı ve kapı üstü noktası (oda adı hapıyla aynı yer). */
export function odaKapisi(y: Yerlesim, odaAdi: (odaId: string) => string | null): CakismaBaglami['oda'] {
  return (odaId) => {
    const o = y.odalar.find((r) => r.id === odaId);
    return o ? { ad: odaAdi(odaId), ...odaHapNoktasi(y, o) } : null;
  };
}

const oncelik = (e: Etiket): number => e.oncelik ?? VARSAYILAN_ONCELIK[e.tur];

/** Kamera hedefinin bulunduğu (yoksa 6 m içindeki en yakın) oda. */
export function odakOdasi(y: Yerlesim, hedef: { readonly x: number; readonly z: number }): string | null {
  const merkez = (s: Dikdortgen) => ({ x: (s.x0 + s.x1) / 2, z: (s.z0 + s.z1) / 2 });
  const icinde = y.odalar.find((o) => hedef.x >= o.sinir.x0 && hedef.x <= o.sinir.x1 && hedef.z >= o.sinir.z0 && hedef.z <= o.sinir.z1);
  if (icinde) return icinde.id;
  let en: { id: string; d: number } | null = null;
  for (const o of y.odalar) {
    const m = merkez(o.sinir);
    const d = Math.hypot(m.x - hedef.x, m.z - hedef.z);
    if (d < 6 && (en === null || d < en.d)) en = { id: o.id, d };
  }
  return en?.id ?? null;
}

/** Odak dışı odada birbirine binen boştaki çalışanlar tek toplu hapa iner (koşan/balonlu olan kendi hapında kalır). */
function odalariTopla(plan: readonly Etiket[], b: CakismaBaglami): Etiket[] {
  const gruplar = new Map<string, Array<{ e: Etiket; k: Kutu }>>();
  for (const e of plan) {
    if (e.tur !== 'karakter' || e.oda == null || e.oda === b.odakOda || oncelik(e) === 0) continue;
    const n = b.ekran(e);
    if (!n) continue;
    const l = gruplar.get(e.oda) ?? [];
    l.push({ e, k: kutuHesapla(n, e) });
    gruplar.set(e.oda, l);
  }
  const toplanan = new Set<Etiket>();
  const toplular = new Map<string, Etiket>();
  for (const [odaId, l] of gruplar) {
    if (l.length < 2 || !l.some((a, i) => l.some((c, j) => j > i && kesisir(a.k, c.k)))) continue;
    const oda = b.oda(odaId);
    if (!oda) continue;
    for (const { e } of l) toplanan.add(e);
    toplular.set(odaId, {
      anahtar: `t:${odaId}`, tur: 'toplu', ana: `${oda.ad ?? 'Oda'} · ${l.length}`, ikinci: null, nokta: null, rozet: null,
      soluk: false, hedef: { tur: 'nokta', x: oda.x, y: oda.y, z: oda.z }, oda: odaId, oncelik: 2,
    });
  }
  if (toplular.size === 0) return [...plan];
  const sonuc: Etiket[] = [];
  for (const e of plan) {
    if (toplanan.has(e)) {
      const t = e.oda == null ? undefined : toplular.get(e.oda);
      if (t && !sonuc.includes(t)) sonuc.push(t);
      continue;
    }
    // Toplu hap oda adını taşır: aynı odanın kapı hapı düşer.
    if (e.tur === 'oda' && e.oda != null && toplular.has(e.oda)) continue;
    sonuc.push(e);
  }
  return sonuc;
}

/** Kısaltma adımları: tam → ikinci satırsız → kısa ad. */
function bicimler(e: Etiket): Etiket[] {
  const l: Etiket[] = [e];
  if (e.tur === 'oda') return l;
  if (e.tur === 'toplu') {
    // "Kreatif Stüdyo · 4" → "Kreatif… · 4": sayı korunur.
    const i = e.ana.lastIndexOf(' · ');
    const ad = i < 0 ? e.ana : e.ana.slice(0, i);
    if (ad.length > KISA_AD) l.push({ ...e, ana: `${kisaAd(ad, KISA_AD)}${i < 0 ? '' : e.ana.slice(i)}` });
    return l;
  }
  if (e.ikinci !== null) l.push({ ...e, ikinci: null });
  if (e.kisa !== undefined) {
    l.push({ ...e, ikinci: null, ana: e.kisa });
    return l;
  }
  const kisa = kisaAd(e.ana, KISA_AD);
  if (kisa !== e.ana) l.push({ ...e, ikinci: null, ana: kisa });
  return l;
}

/** Çakışmasız plan: girdi sırası korunur, çakışanlar kısalır ya da düşer. */
export function cakismaCoz(plan: readonly Etiket[], b: CakismaBaglami): Etiket[] {
  const aday = odalariTopla(plan, b);
  const sira = aday.map((e, i) => ({ e, i, n: b.ekran(e) })).sort((a, c) => oncelik(a.e) - oncelik(c.e) || a.i - c.i);
  const yerlesen: Kutu[] = [];
  const secilen = new Map<number, Etiket>();
  for (const { e, i, n } of sira) {
    // Ekran dışındaki hap çizilmez; planda kalır (kamera dönünce yeniden değerlendirilir).
    if (n === null) {
      secilen.set(i, e);
      continue;
    }
    // Önce yerinde kısaltarak, sonra yukarı kaydırarak dene; hiçbiri sığmazsa gizlenir. Sınır verilmişse her aday
    // bina içine itilir (dış duvar dışına taşmaz); yalnız hiçbir biçimi binaya sığmayan hap ikinci turda sınırsız denenir.
    // Sıradan oda hapı kapı üstünde kalır; öne alınmış (prestij) oda hapı gerekirse kayar.
    const kaymalar = e.tur === 'oda' && oncelik(e) >= VARSAYILAN_ONCELIK.oda ? [0] : KAYDIRMALAR;
    let sigdi = false;
    yerlesim: for (const sinir of b.sinir ? [b.sinir, null] : [null]) {
      if (sinir === null && sigdi) break;
      for (const kaydir of kaymalar) {
        for (const b0 of bicimler(e)) {
          let bicim = kaydir === 0 ? b0 : { ...b0, kaydir };
          let k = kutuHesapla(n, bicim);
          if (sinir) {
            const it = iceriIt(k, sinir);
            if (!it) continue;
            sigdi = true;
            if (it.dx !== 0 || it.dy !== 0) {
              bicim = { ...bicim, kaydir: (bicim.kaydir ?? 0) + it.dy, kaydirX: it.dx };
              k = kutuHesapla(n, bicim);
            }
          }
          if (yerlesen.some((y) => kesisir(y, k))) continue;
          yerlesen.push(k);
          secilen.set(i, bicim);
          break yerlesim;
        }
      }
    }
  }
  return aday.flatMap((_, i) => {
    const e = secilen.get(i);
    return e === undefined ? [] : [e];
  });
}

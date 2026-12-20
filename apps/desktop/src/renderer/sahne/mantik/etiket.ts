// Etiket planı (plan §12.5, v4 §26.5): tek DOM katmanı, en çok 40 hap. Odak dışı kanat tek toplu
// hap, ortak alan bloğunda varsayılan üç bölge hapı; bütçe aşılırsa kameraya uzak odak kanatları toplanır.
import type { Gosterim } from '@ofis/sahne-model';
import type { Oda, YanBolgeId, Yerlesim } from '@ofis/yerlesim';
import type { Adlar } from './adlar.js';
import { NOKTA_CSS, guvenliRenk } from './renk.js';
import { BUTCE, RENK } from './sabitler.js';

export type EtiketTuru = 'karakter' | 'kanat' | 'bolge' | 'oda' | 'toplu' | 'uygulama' | 'ipucu' | 'artefakt';

export type EtiketHedefi =
  | { readonly tur: 'karakter'; readonly id: string }
  | { readonly tur: 'nokta'; readonly x: number; readonly y: number; readonly z: number };

export interface Etiket {
  readonly anahtar: string;
  readonly tur: EtiketTuru;
  readonly ana: string;
  readonly ikinci: string | null;
  readonly nokta: string | null;
  readonly rozet: string | null;
  readonly soluk: boolean;
  readonly hedef: EtiketHedefi;
  /** Karakterin ana bina odası (çakışmada odak dışı oda toplanır). */
  readonly oda?: string | null;
  /** Çakışma önceliği: küçük olan önce yerleşir (yoksa türden). */
  readonly oncelik?: number;
  /** Artefakt küçük resminin renk tonu (0-359); yoksa küçük resim yok. */
  readonly onizleme?: number | null;
  /** Çakışmada kullanılacak kısa biçim (anlamı taşıyan son ek korunur); yoksa ad genel kırpılır. */
  readonly kisa?: string;
  /** Çakışma çözümünün dikey kaydırması (px, yukarı negatif). */
  readonly kaydir?: number;
  /** Bina sınırına itmenin yatay kaydırması (px, sağa pozitif). */
  readonly kaydirX?: number;
}

export interface KarakterDurumu {
  readonly id: string;
  /** Oturduğu yerin kanadı; ortak alanda null. */
  readonly kanatId: string | null;
  readonly bolge: YanBolgeId | null;
  readonly yolda: boolean;
  readonly gosterim: Gosterim;
  readonly rozet?: string | null;
  /** Oturduğu kanat odası; ortak alanda/girişte null. */
  readonly oda?: string | null;
}

export interface NoktaEki {
  readonly anahtar: string;
  readonly tur: 'uygulama' | 'ipucu' | 'artefakt';
  readonly metin: string;
  /** Artefakt küçük resminin renk tonu. */
  readonly onizleme?: number;
  /** Canlı çapa: konum her karede `basNoktasi(canli)`'dan (yürüyen kedi); x/y/z yalnız ilk değer. */
  readonly canli?: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Patron hapı (renderer'a özel, statik): metin çağıranın kayıt modu korumasından geçmiş olmalı. */
export interface PatronEki {
  readonly metin: string;
  /** Patron odası: hap odanın kanadıyla birlikte açılır ya da kanat hapına toplanır. */
  readonly odaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface EtiketBaglami {
  readonly yerlesim: Yerlesim;
  readonly adlar: Adlar;
  readonly karakterler: readonly KarakterDurumu[];
  readonly ekler?: readonly NoktaEki[];
  readonly patron?: PatronEki | null;
  /** Seçili kurum; null = tümü (v4 §26.6). */
  readonly odakKurum: string | null;
  readonly kameraHedef: { readonly x: number; readonly z: number };
  readonly kameraMesafe: number;
  readonly kisaEtiket: boolean;
  readonly butce?: number;
}

/** Bu mesafeden uzakta ikinci satır kendiliğinden gizlenir. */
export const KISA_ETIKET_MESAFE = 70;
/** Kamera ortak alan bloğuna bu kadar yakınsa bölge hapları tek tek adlara açılır. */
export const YAN_YAKIN_MESAFE = 40;
/** Bu mesafeden uzakta uzun adlar kısaltılır (kamera uzaklığına göre kısa etiket). */
export const UZAK_AD_MESAFE = 105;
const UZAK_AD_UZUNLUK = 12;

/** `ruzgar-commerce-site`, n=12 → `ruzgar-comm…`: en çok `n` karakter. */
export function kisaAd(ad: string, n: number): string {
  return ad.length > n ? `${ad.slice(0, Math.max(1, n - 1))}…` : ad;
}
const BOLGE_KISA: Readonly<Record<YanBolgeId, string>> = { gecici: 'Yeni İş / Geçici Ofis', salon: 'Bekleme Salonu', arsiv: 'Arşiv' };
/** Çakışmada bölge hapının kısa adı: "boş"/sayı son eki kırpılmaz (canlı 5 bulgu 9). */
const BOLGE_EN_KISA: Readonly<Record<YanBolgeId, string>> = { gecici: 'Yeni İş', salon: 'Salon', arsiv: 'Arşiv' };
/** Prestij odası kapı hapı kurum tabelasıdır: boştaki çalışandan ve toplu haptan önce yerleşir. */
const PRESTIJ_ODA_ONCELIGI = 1;
const KOSAN: ReadonlySet<string> = new Set([
  'kuyrukta', 'basladi', 'okuyor', 'dusunuyor', 'yaziyor', 'komut', 'ariyor', 'onay_bekliyor', 'limit', 'devir', 'salonda_calisiyor',
]);

export function kosuyorMu(g: Gosterim): boolean {
  return KOSAN.has(g.durum);
}

/** Üst bar özeti: limit bekleyen çalışıyor sayılmaz, ayrı sayılır (canlı 6 F); `disla` (ziyaretçi) sayılmaz. */
export function calisanSay(goruntu: Iterable<readonly [string, Gosterim]>, disla: (id: string) => boolean):
{ calisan: number; limitte: number } {
  let calisan = 0;
  let limitte = 0;
  for (const [id, g] of goruntu) {
    if (disla(id) || !kosuyorMu(g)) continue;
    if (g.durum === 'limit') limitte += 1;
    else calisan += 1;
  }
  return { calisan, limitte };
}

const YAN_BOLGELER: ReadonlySet<string> = new Set(['gecici', 'salon', 'arsiv']);

/** Karakterin etiket durumu: kahve köşesi salonda sayılır; okuma masası arşivde. */
export function karakterDurumu(y: Yerlesim, id: string, g: Gosterim, yolda: boolean): KarakterDurumu {
  if (g.konum === 'kahve') return { id, kanatId: null, bolge: 'salon', yolda, gosterim: g };
  if (g.konum === 'giris') return { id, kanatId: null, bolge: null, yolda, gosterim: g, oda: null };
  const yer = g.konum === 'okuma'
    ? y.yerler.find((r) => r.tur === 'okuma')
    : (y.yerler.find((r) => r.sahip === id) ?? y.yerler.find((r) => r.projeId === id));
  const bolge = yer && YAN_BOLGELER.has(yer.bolge) ? (yer.bolge as YanBolgeId) : null;
  const oda = bolge === null && yer && y.odalar.some((o) => o.id === yer.bolge) ? yer.bolge : null;
  return { id, kanatId: bolge === null ? (yer?.kanatId ?? null) : null, bolge, yolda, gosterim: g, oda };
}

function karakterEtiketi(k: KarakterDurumu, b: EtiketBaglami, kisa: boolean): Etiket {
  const g = k.gosterim;
  const aciklama = kisa ? null : b.adlar.projeKurumu(k.id);
  const ad = b.adlar.karakter(k.id);
  const onemli = kosuyorMu(g) || g.balon !== null;
  return {
    anahtar: `k:${k.id}`, tur: 'karakter', ana: b.kameraMesafe > UZAK_AD_MESAFE && !onemli ? kisaAd(ad, UZAK_AD_UZUNLUK) : ad,
    ikinci: g.balon ?? (g.siraNo !== null ? `Sırada · ${g.siraNo}` : aciklama),
    nokta: NOKTA_CSS[g.nokta], rozet: k.rozet ?? null, soluk: g.durum === 'salonda',
    hedef: { tur: 'karakter', id: k.id }, oda: k.oda ?? null,
    // Çalışan (koşan/balonlu) karakter önce, sonra yürüyen ve girişteki ziyaretçi, en son boştaki.
    oncelik: onemli ? 0 : k.yolda || g.konum === 'giris' ? 2 : 3,
  };
}

function merkez(s: { x0: number; z0: number; x1: number; z1: number }): { x: number; z: number } {
  return { x: (s.x0 + s.x1) / 2, z: (s.z0 + s.z1) / 2 };
}

/** Kapı üstü oda hapı yüksekliği; patron süitinin güney odalarında hap kendi cam cephesine iner. */
export const ODA_HAP_Y = 2.45;
const SUIT_HAP_Y = 1.2;

/**
 * Oda adı hapının çapası: kapının üstü. Patron süitinin güney odalarında (kişisel odalar, kayıt modunda Toplantı Odası)
 * kapı üstündeki hap koridorun karşısındaki patron odası camına izdüşer; bu odalarda hap kendi camının önüne iner.
 */
export function odaHapNoktasi(y: Yerlesim, o: Oda): { readonly x: number; readonly y: number; readonly z: number } {
  const kapi = y.kapilar.find((k) => k.id === o.kapiId);
  const x = kapi?.x ?? merkez(o.sinir).x;
  const z = kapi?.z ?? merkez(o.sinir).z;
  const suit = o.taraf === 'guney' && y.odalar.some((r) => r.patron && r.kanatId === o.kanatId);
  return suit ? { x, y: SUIT_HAP_Y, z: z + 0.3 } : { x, y: ODA_HAP_Y, z };
}

/** Noktanın dikdörtgene uzaklığı (içindeyse 0). */
function dikdortgeneUzaklik(s: { x0: number; z0: number; x1: number; z1: number }, p: { x: number; z: number }): number {
  return Math.hypot(Math.max(s.x0 - p.x, 0, p.x - s.x1), Math.max(s.z0 - p.z, 0, p.z - s.z1));
}

/** Kameranın ortak alana uzaklığı: en yakın bölgeye (derin ya da geniş blokta da bölge bazında). */
function ortakUzaklik(y: Yerlesim, p: { x: number; z: number }): number {
  const l = y.yanBina.bolgeler.map((b) => dikdortgeneUzaklik(b.sinir, p));
  return l.length > 0 ? Math.min(...l) : dikdortgeneUzaklik(y.sinirlar.yan, p);
}

export function etiketPlani(b: EtiketBaglami): Etiket[] {
  const butce = Math.min(b.butce ?? BUTCE.domEtiket, BUTCE.domEtiket);
  const y = b.yerlesim;
  const kisa = b.kisaEtiket || b.kameraMesafe > KISA_ETIKET_MESAFE;
  const gorunen = b.karakterler.filter((k) => k.gosterim.konum !== 'gizli');

  // 1) Her zaman: uygulama/ipucu hapları ve yürüyen karakterler.
  const sabit: Etiket[] = (b.ekler ?? []).map((e) => ({
    anahtar: e.anahtar, tur: e.tur, ana: e.metin, ikinci: null, nokta: e.tur === 'uygulama' ? (NOKTA_CSS.yesil ?? null) : null,
    rozet: null, soluk: false, oncelik: 1, onizleme: e.onizleme ?? null,
    hedef: e.canli === undefined ? { tur: 'nokta', x: e.x, y: e.y, z: e.z } : { tur: 'karakter', id: e.canli },
  }));
  // Yürüyenler ve girişteki dış CLI ziyaretçileri (M7) her zaman kendi hapıyla.
  const giriste = (k: KarakterDurumu): boolean => k.gosterim.konum === 'giris';
  for (const k of gorunen) if (k.yolda || giriste(k)) sabit.push(karakterEtiketi(k, b, kisa));

  // 2) Ortak alan: varsayılan üç toplu hap; kamera yakınsa tek tek adlar.
  const yanBolgede = gorunen.filter((k) => !k.yolda && !giriste(k) && k.kanatId === null);
  const yanYakin = ortakUzaklik(y, b.kameraHedef) < (y.sinirlar.yan.x1 - y.sinirlar.yan.x0) / 2
    && b.kameraMesafe < YAN_YAKIN_MESAFE;
  const bolgeHaplari: Etiket[] = y.yanBina.bolgeler.map((bolge) => {
    const m = merkez(bolge.sinir);
    const uzak = bolge.sayac.uzak > 0 ? ` · ${bolge.sayac.uzak} uzak` : '';
    const ek = bolge.bos ? ' — boş' : ` · ${bolge.sayac.yerel}${uzak}`;
    const ana = `${BOLGE_KISA[bolge.id]}${ek}`;
    const kosan = yanBolgede.filter((k) => k.bolge === bolge.id && kosuyorMu(k.gosterim)).length;
    return {
      anahtar: `b:${bolge.id}`, tur: 'bolge', ana, kisa: `${BOLGE_EN_KISA[bolge.id]}${ek}`, ikinci: kosan > 0 ? `${kosan} koşuyor` : null,
      nokta: null, rozet: null, soluk: bolge.bos, hedef: { tur: 'nokta', x: m.x, y: 2.6, z: m.z },
    };
  });
  // Koşu yapan ortak alan karakteri bölge hapına gömülmez: kendi hapıyla görünür.
  const yanKosan = yanBolgede.filter((k) => kosuyorMu(k.gosterim)).map((k) => karakterEtiketi(k, b, kisa));
  let yan: Etiket[] = yanYakin ? yanBolgede.map((k) => karakterEtiketi(k, b, kisa)) : [...bolgeHaplari, ...yanKosan];

  // 3) Kanatlar: odak kanadı tek tek, odak dışı tam bir toplu hap.
  const kanatKarakterleri = new Map<string, KarakterDurumu[]>();
  for (const k of gorunen) {
    if (k.yolda || k.kanatId === null) continue;
    const l = kanatKarakterleri.get(k.kanatId) ?? [];
    l.push(k);
    kanatKarakterleri.set(k.kanatId, l);
  }
  // Patron: çalışanlar gibi kanadı açıksa tek hap (uzakta kısa ad), kanat toplanınca kanat hapına iner.
  const patron = b.patron ?? null;
  const patronKanadi = patron ? (y.odalar.find((o) => o.id === patron.odaId)?.kanatId ?? null) : null;
  const patronHapi = (p: PatronEki): Etiket => ({
    anahtar: 'p:patron', tur: 'karakter', ana: b.kameraMesafe > UZAK_AD_MESAFE ? kisaAd(p.metin, UZAK_AD_UZUNLUK) : p.metin,
    ikinci: null, nokta: null, rozet: null, soluk: false, hedef: { tur: 'nokta', x: p.x, y: p.y, z: p.z }, oda: null, oncelik: 1,
  });
  const kanatHapi = (id: string): Etiket => {
    const kanat = y.kanatlar.find((k) => k.id === id);
    const liste = kanatKarakterleri.get(id) ?? [];
    const kosan = liste.filter((k) => kosuyorMu(k.gosterim)).length;
    const m = kanat ? merkez(kanat.sinir) : { x: 0, z: 0 };
    return {
      anahtar: `w:${id}`, tur: 'kanat',
      ana: `${b.adlar.kanat(id)} · ${kanat?.oturanSayisi ?? liste.length}${kosan > 0 ? ` · ${kosan} koşuyor` : ''}`,
      ikinci: null, nokta: kosan > 0 ? (NOKTA_CSS.yesil ?? null) : null, rozet: null, soluk: false,
      hedef: { tur: 'nokta', x: m.x, y: 2.8, z: m.z },
    };
  };
  const odakta = (kurumId: string | null): boolean => b.odakKurum === null || kurumId === b.odakKurum;
  const acik = new Set(y.kanatlar.filter((k) => odakta(k.kurumId)).map((k) => k.id));
  const say = (): number => {
    let n = sabit.length + yan.length;
    for (const k of y.kanatlar) n += acik.has(k.id) ? (kanatKarakterleri.get(k.id)?.length ?? 0) + (k.id === patronKanadi ? 1 : 0) : 1;
    return n;
  };
  // Bütçe: kameraya en uzak açık grup (kanat ya da tek tek açılmış ortak alan) toplanır.
  const YAN = '\u0000yan';
  const uzaklik = (id: string): number => {
    if (id === YAN) return ortakUzaklik(y, b.kameraHedef);
    const s = y.kanatlar.find((r) => r.id === id)?.sinir;
    if (!s) return 0;
    const m = merkez(s);
    return Math.hypot(m.x - b.kameraHedef.x, m.z - b.kameraHedef.z);
  };
  let yanAcik = yanYakin;
  while (say() > butce) {
    const adaylar = [...acik, ...(yanAcik ? [YAN] : [])];
    const enUzak = adaylar.sort((a, c) => uzaklik(c) - uzaklik(a))[0];
    if (enUzak === undefined) break;
    if (enUzak === YAN) {
      yanAcik = false;
      yan = [...bolgeHaplari, ...yanKosan];
    } else acik.delete(enUzak);
  }

  const plan: Etiket[] = [...sabit, ...yan];
  for (const k of y.kanatlar) {
    if (!acik.has(k.id)) {
      plan.push(kanatHapi(k.id));
      continue;
    }
    if (patron && k.id === patronKanadi) plan.push(patronHapi(patron));
    for (const c of kanatKarakterleri.get(k.id) ?? []) plan.push(karakterEtiketi(c, b, kisa));
  }

  // 4) Kalan bütçe: açık kanatların oda hapları; prestij odaları önce, sonra kameraya yakın olan.
  const kanatRengi = (id: string): string | null => y.kanatlar.find((k) => k.id === id)?.renk ?? null;
  const odalar = y.odalar
    .filter((o) => acik.has(o.kanatId))
    .map((o) => ({ o, d: Math.hypot(merkez(o.sinir).x - b.kameraHedef.x, merkez(o.sinir).z - b.kameraHedef.z) }))
    .sort((a, c) => Number(c.o.prestijli) - Number(a.o.prestijli) || a.d - c.d);
  for (const { o } of odalar) {
    if (plan.length >= butce) break;
    const ad = b.adlar.oda(o.id);
    if (ad === null) continue;
    plan.push({
      // Kapı üstü oda adı hapı, ekip renginde nokta (plan §12.2).
      anahtar: `o:${o.id}`, tur: 'oda', ana: ad, ikinci: null, nokta: guvenliRenk(o.renk ?? kanatRengi(o.kanatId), RENK.kanatVarsayilan), rozet: null, soluk: true,
      hedef: { tur: 'nokta', ...odaHapNoktasi(y, o) }, oda: o.id, oncelik: o.prestijli ? PRESTIJ_ODA_ONCELIGI : 5,
    });
  }
  return plan.slice(0, butce);
}

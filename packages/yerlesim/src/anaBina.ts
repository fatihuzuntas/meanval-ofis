// Ana bina: satırlar (doğu–batı koridoru + kuzey/güney cephe şeritleri), iki yana yaslı odalar ve kanat dizileri
// (plan §12.2, v4 §26.5; kare düzen 22 Kas 2026). Patron süiti satır 0'ın batı ucunda iki cepheyi kaplar.
import type { CozulmusOda } from './cozum.js';
import { dogalGenislik } from './kanatlar.js';
import type { KanatSahibi, KatGirdisi, PlanOdasi } from './kanatlar.js';
import { CEKIRDEK_KANAT, KISISEL_KURUM } from './kimlikler.js';
import type { KatPlani, SeritBirimi } from './kat.js';
import { KOLTUK_MASA_ARALIGI, patronMasasi, yuvaKonumu } from './patron.js';
import {
  GrafKurucu, KAPI_GENISLIK, KOLTUK_ARALIK, KORIDOR_GENISLIK, ODA_DERINLIK, SATIR_DERINLIK, dikdortgen, yuvarla,
} from './sabitler.js';
import type { Kanat, KanatNesnesi, Kapi, Oda, Tabela, Taraf, Yer } from './tipler.js';

const YARIM_KORIDOR = KORIDOR_GENISLIK / 2;
const YARIM_SATIR = SATIR_DERINLIK / 2;
const KAPI_IC_PAYI = 0.6;
const TESLIM_PAYI = 0.8;
const MASA_YARIM_DERINLIK = 0.45;

export interface AnaBinaSonucu {
  readonly kanatlar: Kanat[];
  readonly odalar: Oda[];
  readonly yerler: Yer[];
  readonly kapilar: Kapi[];
  readonly tabelalar: Tabela[];
  /** Satır başına koridorun doğu ucundaki eksen düğümü (ortak alan omurgasına bağlanır); batı ucu `koridor:r:bati`. */
  readonly koridorUclari: string[];
  /** Satır başına koridor ekseni (z). */
  readonly koridorZ: number[];
}

type EksenDugumu = (x: number, tur: 'koridor' | 'kanat-giris', kanatId: string | null, id?: string) => string;

interface Yerlesik {
  readonly oda: CozulmusOda;
  readonly x0: number;
  readonly genislik: number;
}

interface SatirBaglami {
  readonly r: number;
  readonly koridorZ: number;
  readonly graf: GrafKurucu;
  readonly sonuc: AnaBinaSonucu;
  readonly eksenDugumu: EksenDugumu;
  /** Sahip kimliği başına açılmış kanat sayısı (ikinci dizi `<sahip>:2`). */
  readonly sayac: Map<string, number>;
}

function planOdasi(kat: KatGirdisi, b: SeritBirimi): PlanOdasi | undefined {
  return kat[b.kaynak][b.indeks];
}

function kanatKimligi(sayac: Map<string, number>, sahip: KanatSahibi): string {
  const n = (sayac.get(sahip.id) ?? 0) + 1;
  sayac.set(sahip.id, n);
  return n === 1 ? sahip.id : `${sahip.id}:${n}`;
}

export function anaBinayiKur(kat: KatGirdisi, plan: KatPlani, graf: GrafKurucu): AnaBinaSonucu {
  const sonuc: AnaBinaSonucu = {
    kanatlar: [], odalar: [], yerler: [], kapilar: [], tabelalar: [], koridorUclari: [], koridorZ: [],
  };
  const sayac = new Map<string, number>();
  const bati = plan.batiOmurga;
  for (let r = 0; r < plan.satirSayisi; r++) {
    const koridorZ = r * SATIR_DERINLIK;
    // Satır koridorunun eksen düğümleri x'e göre; sonda sıralanıp ardışık bağlanır.
    const eksen = new Map<number, string>();
    const eksenDugumu: EksenDugumu = (x, tur, kanatId, id) => {
      const xr = yuvarla(x);
      const var_ = eksen.get(xr);
      if (var_ !== undefined) return var_;
      const d = graf.dugum(id ?? `koridor:${r}:${xr}`, tur, xr, koridorZ, kanatId);
      eksen.set(xr, d);
      return d;
    };
    const b: SatirBaglami = { r, koridorZ, graf, sonuc, eksenDugumu, sayac };
    if (r === 0) suitKur(kat, plan, b);
    for (const serit of plan.seritler.filter((s) => s.satir === r)) {
      let x = bati + serit.bas;
      let dizi: { sahip: KanatSahibi; odalar: Yerlesik[] } | null = null;
      const kapat = (): void => {
        if (dizi) kanatKur(dizi.sahip, dizi.odalar, serit.taraf, b);
        dizi = null;
      };
      serit.birimler.forEach((birim, i) => {
        const po = planOdasi(kat, birim);
        if (!po) return;
        // Şeridin son odası satır sonuna tam oturur (yuvarlama artığı kalmaz).
        const son = i === serit.birimler.length - 1 && serit.bos < 1e-6;
        const genislik = son ? bati + plan.satirUzunlugu - x : birim.genislik;
        if (dizi?.sahip.id !== po.sahip.id) kapat();
        dizi ??= { sahip: po.sahip, odalar: [] };
        dizi.odalar.push({ oda: po.oda, x0: x, genislik });
        x += genislik;
      });
      kapat();
    }
    const dogu = eksenDugumu(bati + plan.satirUzunlugu, 'koridor', null, `koridor:${r}:dogu`);
    // Batı omurgası: satırın batı ucu bir üst satırınkine bağlanır (alt satırlar binayı dolaşmaz).
    if (bati > 0) {
      const batiUc = eksenDugumu(bati / 2, 'koridor', null, `koridor:${r}:bati`);
      if (r > 0) graf.kenar(`koridor:${r - 1}:bati`, batiUc);
    }
    const sirali = [...eksen.entries()].sort((a, c) => a[0] - c[0]);
    for (let j = 1; j < sirali.length; j++) {
      const onceki = sirali[j - 1];
      const simdiki = sirali[j];
      if (onceki && simdiki) graf.kenar(onceki[1], simdiki[1]);
    }
    sonuc.koridorUclari.push(dogu);
    sonuc.koridorZ.push(koridorZ);
  }
  ofisTabelasi(plan, sonuc);
  return sonuc;
}

/** Patron süiti: kuzeyde patron odası, güneyde kişisel odalar (ya da Toplantı Odası) aynı ayak izinde. */
function suitKur(kat: KatGirdisi, plan: KatPlani, b: SatirBaglami): void {
  const x0 = plan.batiOmurga;
  const p = plan.suitGenislik;
  const id = kanatKimligi(b.sayac, kat.suit.sahip);
  const giris = b.eksenDugumu(x0, 'kanat-giris', id, `kanat-giris:${id}`);
  odaKur(kat.suit.patron, id, 'kuzey', x0, p, b);
  const dogal = kat.suit.guney.map((o) => dogalGenislik(o));
  const top = dogal.reduce((t, w) => t + w, 0);
  let x = x0;
  kat.suit.guney.forEach((o, i) => {
    const w = i === kat.suit.guney.length - 1 ? x0 + p - x : ((dogal[i] ?? 0) * p) / top;
    odaKur(o, id, 'guney', x, w, b);
    x += w;
  });
  const odalar = [kat.suit.patron, ...kat.suit.guney];
  const s = kat.suit.sahip;
  b.sonuc.kanatlar.push({
    id, kurumId: s.kurumId, ad: s.ad, renk: s.renk, taraf: null,
    sinir: dikdortgen(x0, b.koridorZ - YARIM_SATIR, x0 + p, b.koridorZ + YARIM_SATIR), satir: 0, koridorZ: yuvarla(b.koridorZ),
    girisDugumu: giris, odaIdleri: odalar.map((o) => o.id),
    oturanSayisi: odalar.reduce((t, o) => t + o.oturanlar.length, 0),
    nesneler: s.kurumId === KISISEL_KURUM ? kisiselNesneler(x0, b.koridorZ) : [],
    prestijli: s.prestijli, amblem: s.amblem,
  });
  if (s.kurumId !== null) {
    b.sonuc.tabelalar.push({ id: `tabela:${id}`, tur: 'kurum', kanatId: id, x: yuvarla(x0), z: yuvarla(b.koridorZ - YARIM_KORIDOR) });
  }
}

/** Bir cephe şeridindeki aynı sahipli ardışık odalar: tek kanat (sınır = şerit + koridorun o yarısı). */
function kanatKur(sahip: KanatSahibi, odalar: readonly Yerlesik[], taraf: Taraf, b: SatirBaglami): void {
  const id = kanatKimligi(b.sayac, sahip);
  const x0 = odalar[0]?.x0 ?? 0;
  const son = odalar.at(-1);
  const x1 = son ? son.x0 + son.genislik : x0;
  const giris = b.eksenDugumu(x0, 'kanat-giris', id, `kanat-giris:${id}`);
  for (const o of odalar) odaKur(o.oda, id, taraf, o.x0, o.genislik, b);
  const kuzey = taraf === 'kuzey';
  b.sonuc.kanatlar.push({
    id, kurumId: sahip.kurumId, ad: sahip.ad, renk: sahip.renk, taraf,
    sinir: dikdortgen(x0, kuzey ? b.koridorZ - YARIM_SATIR : b.koridorZ, x1, kuzey ? b.koridorZ : b.koridorZ + YARIM_SATIR),
    satir: b.r, koridorZ: yuvarla(b.koridorZ), girisDugumu: giris, odaIdleri: odalar.map((o) => o.oda.id),
    oturanSayisi: odalar.reduce((t, o) => t + o.oda.oturanlar.length, 0), nesneler: [],
    prestijli: sahip.prestijli, amblem: sahip.amblem,
  });
  if (sahip.kurumId !== null) {
    b.sonuc.tabelalar.push({
      id: `tabela:${id}`, tur: 'kurum', kanatId: id, x: yuvarla(x0),
      z: yuvarla(b.koridorZ + (kuzey ? -YARIM_KORIDOR : YARIM_KORIDOR)),
    });
  }
}

/** Ofis tabelası tek: çekirdeğin ilk kanadının batı ucunda (yoksa süitin doğu ucunda), koridor ekseninde. */
function ofisTabelasi(plan: KatPlani, sonuc: AnaBinaSonucu): void {
  const k = sonuc.kanatlar.find((d) => d.id === CEKIRDEK_KANAT);
  const suit = sonuc.kanatlar[0];
  const kanatId = k?.id ?? suit?.id;
  if (kanatId === undefined) return;
  const x = k ? k.sinir.x0 : plan.batiOmurga + plan.suitGenislik;
  sonuc.tabelalar.push({ id: 'tabela:ofis', tur: 'ofis', kanatId, x: yuvarla(x), z: yuvarla(k?.koridorZ ?? 0) });
}

function odaKur(o: CozulmusOda, kanatId: string, taraf: Taraf, x0: number, genislik: number, b: SatirBaglami): void {
  const { koridorZ, graf, sonuc, eksenDugumu } = b;
  const isaret = taraf === 'kuzey' ? -1 : 1;
  const kenarZ = koridorZ + isaret * YARIM_KORIDOR;
  const uzakZ = koridorZ + isaret * (YARIM_KORIDOR + ODA_DERINLIK);
  const x1 = x0 + genislik;
  const merkezX = (x0 + x1) / 2;
  const merkezZ = (kenarZ + uzakZ) / 2;
  const sinir = dikdortgen(x0, Math.min(kenarZ, uzakZ), x1, Math.max(kenarZ, uzakZ));
  const sutun = Math.ceil(o.oturanlar.length / 2);
  // Patron odasında ana masa arka duvara yakın; diğerlerinde oda ortasında, oturan başına bir yuva.
  const masa = o.patron ? patronMasasi(sinir, taraf) : dikdortgen(
    merkezX - Math.max(sutun, 1) * KOLTUK_ARALIK / 2, merkezZ - MASA_YARIM_DERINLIK,
    merkezX + Math.max(sutun, 1) * KOLTUK_ARALIK / 2, merkezZ + MASA_YARIM_DERINLIK,
  );

  // Kapı: koridora bakan cam duvarın ortası; iç düğüm, kapı önü teslim noktası ve eksen düğümü.
  const kapiDugumu = graf.dugum(`kapi:${o.id}`, 'oda-kapi', merkezX, kenarZ + isaret * KAPI_IC_PAYI, kanatId);
  const teslimDugumu = graf.dugum(`teslim:${o.id}`, 'teslim', merkezX, kenarZ - isaret * TESLIM_PAYI, kanatId);
  graf.kenar(kapiDugumu, teslimDugumu);
  graf.kenar(teslimDugumu, eksenDugumu(merkezX, 'koridor', kanatId));
  const kapiId = `kapi:${o.id}`;
  sonuc.kapilar.push({
    id: kapiId, x: yuvarla(merkezX), z: yuvarla(kenarZ), genislik: KAPI_GENISLIK, eksen: 'x',
    ic: kapiDugumu, dis: teslimDugumu,
  });

  // Masanın doğu ucunda iki sıra koridoru; yakın sıra kapıya, uzak sıra yakın sıraya bağlanır.
  const siraX = x1 - 0.5;
  const siraZ = [merkezZ - KOLTUK_MASA_ARALIGI, merkezZ + KOLTUK_MASA_ARALIGI];
  const siralar = siraZ.map((z, i) => graf.dugum(`sira:${o.id}:${i}`, 'sira', siraX, z, kanatId));
  const yakin = taraf === 'kuzey' ? 1 : 0;
  const yakinSira = siralar[yakin];
  const uzakSira = siralar[1 - yakin];
  if (yakinSira !== undefined && uzakSira !== undefined) {
    graf.kenar(uzakSira, yakinSira);
    graf.kenar(yakinSira, kapiDugumu);
  }

  o.oturanlar.forEach((oturan, i) => {
    const sira = i % 2;
    const { x, z, yon } = yuvaKonumu(merkezX, merkezZ, sutun, i);
    const id = `yer:${o.id}:${i}`;
    graf.dugum(id, 'yer', x, z, kanatId);
    const siraDugumu = siralar[sira];
    if (siraDugumu !== undefined) graf.kenar(id, siraDugumu);
    sonuc.yerler.push({
      id, tur: 'koltuk', bolge: o.id, kanatId, x: yuvarla(x), z: yuvarla(z),
      yon: yuvarla(yon), seviye: 0,
      sahip: oturan.id, projeId: oturan.projeId, kurumId: oturan.ortak?.kurumId ?? o.kurumId,
      renk: oturan.ortak ? oturan.ortak.renk : o.renk, uzak: false, dugum: id,
    });
  });

  sonuc.odalar.push({
    id: o.id, ad: o.ad, kanatId, kurumId: o.kurumId, renk: o.renk, taraf, gm: o.gm, sentetik: o.sentetik,
    patron: o.patron, prestijli: o.prestijli, ortakProje: o.ortakProje, sinir, masa, kapiId, kapiDugumu, teslimDugumu, oturanlar: o.oturanlar.map((t) => t.id),
  });
}

/** Kişisel kanatta yalnız nötr nesneler: duvar takvimi, pano, posta kutusu, zil (v4 §26.5). */
function kisiselNesneler(x0: number, koridorZ: number): KanatNesnesi[] {
  const turler = ['takvim', 'pano', 'posta-kutusu', 'zil'] as const;
  return turler.map((tur, i) => ({ tur, x: yuvarla(x0 + 0.8 + i * 1.0), z: yuvarla(koridorZ - YARIM_KORIDOR) }));
}

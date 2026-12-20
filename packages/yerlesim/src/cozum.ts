// Girdiyi yerleşime hazırlar: kim hangi odada/kanatta/ortak alan bölgesinde (plan §4.1, §12.2, v4 §26.5).
// Prestij kuralı (22 Kas 2026): en az bir kurum prestijliyse yalnız prestijliler + `kisisel` oda alır.
import { katGirdisiKur } from './kanatlar.js';
import type { KatGirdisi } from './kanatlar.js';
import { KISISEL_KURUM, PATRON_ODA_ID, TOPLANTI_ODA_ID } from './kimlikler.js';
import {
  calisanlariTasi, kanatsizKurumOdasi, odaBul, ortakOdalaraYerlestir, prestijliMi, temsilOdasiniGaranti,
} from './odaSecimi.js';
import type { TasinanCalisan } from './odaSecimi.js';
import type {
  CalisanGirdisi, KurumGirdisi, OdaGirdisi, ProjeGirdisi, YerlesimSecenekleri,
} from './tipler.js';

export { CEKIRDEK_KANAT, KISISEL_KURUM, PROJE_KANAT, sentetikOdaId } from './kimlikler.js';

export interface CozulmusOda {
  readonly id: string;
  readonly ad: string;
  readonly kurumId: string | null;
  readonly renk: string | null;
  readonly gm: boolean;
  readonly sentetik: boolean;
  readonly patron: boolean;
  readonly prestijli: boolean;
  readonly ortakProje: boolean;
  /** Oturan sayısından bağımsız en az genişlik (patron, prestij temsil odası); yoksa 0. */
  readonly enAzGenislik: number;
  /** Karakter kimlikleri; proje sorumlusunda proje kimliği. */
  readonly oturanlar: readonly Oturan[];
}

export interface Oturan {
  readonly id: string;
  readonly projeId: string | null;
  /** Ortak proje odasında projenin kurumu ve rengi (yer bunları taşır); diğerlerinde null. */
  readonly ortak: { readonly kurumId: string; readonly renk: string | null } | null;
}

export interface YanProje {
  readonly projeId: string;
  readonly kurumId: string;
  readonly renk: string | null;
  readonly uzak: boolean;
}

export interface Cozum {
  /** Kat planının oda dizileri (süit, çekirdek, galeri, diğer, proje). */
  readonly kat: KatGirdisi;
  readonly gecici: readonly YanProje[];
  readonly salon: readonly YanProje[];
  readonly arsiv: readonly YanProje[];
  /** Uzak aktif/geçici/beklemede kayıtlar: salonun "Uzak projeler" kartlığı. */
  readonly kartlar: readonly YanProje[];
  readonly uyarilar: readonly string[];
}

export interface OdaTaslagi {
  readonly tanim: OdaGirdisi;
  readonly sentetik: boolean;
  readonly ortakProje: boolean;
  readonly oturanlar: Oturan[];
  gm: boolean;
}

export function coz(
  kurumlar: readonly KurumGirdisi[],
  odalar: readonly OdaGirdisi[],
  calisanlar: readonly CalisanGirdisi[],
  projeler: readonly ProjeGirdisi[],
  secenek: YerlesimSecenekleri = {},
): Cozum {
  const uyarilar: string[] = [];
  const kurumHaritasi = new Map<string, KurumGirdisi>();
  for (const k of kurumlar) if (k.arsiv !== true) kurumHaritasi.set(k.id, k);
  const renk = (kurumId: string): string | null => kurumHaritasi.get(kurumId)?.renk ?? null;
  const prestijModu = [...kurumHaritasi.values()].some(prestijliMi);

  // Oda taslakları YAML sırasıyla; arşivli/tanımsız kurumdaki oda düşer.
  const taslaklar = new Map<string, OdaTaslagi>();
  for (const o of odalar) {
    if (o.kurum !== undefined && !kurumHaritasi.has(o.kurum)) {
      uyarilar.push(`Oda "${o.id}" arşivli ya da tanımsız kurumda; sahneye alınmadı`);
      continue;
    }
    if (taslaklar.has(o.id) || o.id === PATRON_ODA_ID || o.id === TOPLANTI_ODA_ID) {
      uyarilar.push(`Yinelenen oda kimliği "${o.id}" yok sayıldı`);
      continue;
    }
    const ortakProje = o.tur === 'ortak-proje' && o.kurum === undefined;
    taslaklar.set(o.id, { tanim: o, sentetik: false, ortakProje, oturanlar: [], gm: false });
  }

  // Prestij düzeninde prestijsiz kurum odası kanat almaz; çalışanları çekirdeğe taşınır (kimse düşmez).
  const tasinan: TasinanCalisan[] = [];
  const kanatsiz = new Set<string>();
  for (const c of calisanlar) {
    const oda = taslaklar.get(c.oda);
    if (!oda) {
      uyarilar.push(`Çalışan "${c.id}" tanımsız/sahne dışı odada ("${c.oda}")`);
      continue;
    }
    if (prestijModu && kanatsizKurumOdasi(oda, kurumHaritasi)) {
      if (!kanatsiz.has(oda.tanim.id)) uyarilar.push(`Oda "${oda.tanim.id}" prestijsiz kurumda; kanat açılmadı`);
      kanatsiz.add(oda.tanim.id);
      tasinan.push({ id: c.id, yonetim: c.tur === 'yonetim' });
      continue;
    }
    oda.oturanlar.push({ id: c.id, projeId: null, ortak: null });
    if (c.tur === 'yonetim') oda.gm = true;
  }
  calisanlariTasi(tasinan, taslaklar);

  const gecici: YanProje[] = [];
  const salon: YanProje[] = [];
  const arsiv: YanProje[] = [];
  const kartlar: YanProje[] = [];
  const ortakBekleyen: YanProje[] = [];
  const ortakIstek = new Map<string, string>();
  for (const p of projeler) {
    if (p.durum === 'haric') continue;
    const kurum = kurumHaritasi.get(p.kurum);
    if (!kurum) {
      uyarilar.push(`Proje "${p.id}" arşivli ya da tanımsız kurumda; sahneye alınmadı`);
      continue;
    }
    const yan: YanProje = { projeId: p.id, kurumId: p.kurum, renk: renk(p.kurum), uzak: p.uzak === true };
    if (p.durum === 'arsiv') arsiv.push(yan);
    else if (p.uzak === true) kartlar.push(yan);
    else if (p.durum === 'gecici') gecici.push(yan);
    else if (p.durum === 'beklemede') salon.push(yan);
    else if (prestijModu && !prestijliMi(kurum) && kurum.id !== KISISEL_KURUM) {
      ortakBekleyen.push(yan);
      if (p.oda !== undefined) ortakIstek.set(p.id, p.oda);
    } else {
      const oda = odaBul(p, taslaklar, kurumHaritasi, uyarilar);
      const ortak = oda.ortakProje ? { kurumId: p.kurum, renk: yan.renk } : null;
      oda.oturanlar.push({ id: p.id, projeId: p.id, ortak });
    }
  }
  ortakOdalaraYerlestir(ortakBekleyen, ortakIstek, taslaklar, uyarilar);
  if (prestijModu) {
    for (const k of kurumHaritasi.values()) if (prestijliMi(k)) temsilOdasiniGaranti(k, taslaklar);
  }

  return {
    kat: katGirdisiKur(kurumlar, kurumHaritasi, taslaklar, {
      prestijModu, kayitModu: secenek.kayitModu === true, suitOdaDolulugu: secenek.suitOdaDolulugu ?? [],
    }, uyarilar),
    gecici, salon, arsiv, kartlar, uyarilar,
  };
}

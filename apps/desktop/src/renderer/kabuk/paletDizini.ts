// ⌘K paleti dizini: Uygulama'nın elindeki veriden (sekmeler, sahne anlığı, kurum listesi) kurulan saf liste.
// RPC yok; eylemler yalnız gezinme/ön doldurma. Kişisel finans ve müşteri verisi dizine girmez.
import type { LayoutGirdisi } from '@ofis/yerlesim';
import { aramaKatla, aramaSozcukleri, type AramaAlani } from '../ortak/arama.js';
import { kurumAdi, type KurumBilgisi } from '../ortak/kurumlar.js';
import { KISISEL_BOLUMLERI, type KisiselBolum } from '../sekmeler/kisiselBolum.js';
import { GRUPLAR, type SekmeId } from './sekmeler.js';

export type PaletGrubu = 'sekmeler' | 'projeler' | 'kurumlar' | 'calisanlar' | 'odalar' | 'komutlar';
export type SahneKomutu = 'sahne-ac' | 'sahne-kapat' | 'ana-ofis' | 'ortak-alanlar' | 'gunduz' | 'aksam' | 'sinema';

export type PaletEylemi =
  | { readonly tur: 'sekme'; readonly sekme: SekmeId }
  | { readonly tur: 'kisisel'; readonly bolum: KisiselBolum }
  | { readonly tur: 'proje'; readonly projeId: string }
  | { readonly tur: 'kurum'; readonly kurumId: string }
  | { readonly tur: 'calisan'; readonly calisanId: string }
  | { readonly tur: 'oda'; readonly kurumId: string | null }
  | { readonly tur: 'komut'; readonly komut: SahneKomutu };

export interface PaletOgesi {
  /** DOM kimliğine uygun, dizin içinde tekil. */
  readonly id: string;
  readonly grup: PaletGrubu;
  readonly etiket: string;
  readonly ek?: string | undefined;
  readonly rozet?: string | undefined;
  readonly soluk?: boolean | undefined;
  /** Boş sorguda önerilir mi. */
  readonly oneri: boolean;
  readonly alanlar: readonly AramaAlani[];
  readonly eylem: PaletEylemi;
}

export const GRUP_ADLARI: Readonly<Record<PaletGrubu, string>> = {
  sekmeler: 'Sekmeler', projeler: 'Projeler', kurumlar: 'Kurumlar', calisanlar: 'Çalışanlar', odalar: 'Odalar', komutlar: 'Komutlar',
};
const GRUP_SIRASI: readonly PaletGrubu[] = ['sekmeler', 'projeler', 'kurumlar', 'calisanlar', 'odalar', 'komutlar'];
export const EN_COK_SATIR = 40;

type ProjeDurumu = LayoutGirdisi['projeler'][number]['durum'];
const DURUM_SIRASI: Readonly<Record<ProjeDurumu, number>> = { aktif: 0, gecici: 1, beklemede: 2, arsiv: 3, haric: 4 };
const DURUM_ROZETI: Readonly<Partial<Record<ProjeDurumu, string>>> = { beklemede: 'Beklemede', arsiv: 'Arşiv', haric: 'Hariç' };
const DURUM_ADI: Readonly<Record<ProjeDurumu, string>> = {
  aktif: 'Aktif', gecici: 'Geçici', beklemede: 'Beklemede', arsiv: 'Arşiv', haric: 'Hariç',
};

export interface DizinGirdisi {
  readonly sahne: Pick<LayoutGirdisi, 'odalar' | 'calisanlar' | 'projeler'> | null;
  readonly kurumlar: readonly KurumBilgisi[];
  readonly sahneAcik: boolean;
  readonly aksam: boolean;
  /** Çalışan seçimi bağlı değilse çalışanlar dizine girmez. */
  readonly calisanlar: boolean;
}

/** DOM kimliği için güvenli parça (ASCII harf/rakam/tire). */
function guvenli(s: string): string {
  return s.replace(/[^A-Za-z0-9_-]/g, '_');
}

function sekmeOgeleri(): PaletOgesi[] {
  const sonuc: PaletOgesi[] = [];
  for (const g of GRUPLAR) {
    for (const s of g.sekmeler) {
      const etiket = s.ad === g.ad ? s.ad : `${g.ad} › ${s.ad}`;
      sonuc.push({ id: `sekme-${s.id}`, grup: 'sekmeler', etiket, oneri: true, alanlar: [s.ad, g.ad], eylem: { tur: 'sekme', sekme: s.id } });
    }
  }
  // Kişisel alt bölümleri yalnız adla girer; içerik (not, finans) dizine girmez.
  for (const b of KISISEL_BOLUMLERI) {
    sonuc.push({
      id: `sekme-kisisel-${b.id}`, grup: 'sekmeler', etiket: `Kişisel › ${b.ad}`, oneri: false,
      alanlar: ['Kişisel', b.ad], eylem: { tur: 'kisisel', bolum: b.id },
    });
  }
  return sonuc;
}

function komutOgeleri(sahneAcik: boolean, aksam: boolean): PaletOgesi[] {
  const k = (komut: SahneKomutu, etiket: string, ...ek: string[]): PaletOgesi => (
    { id: `komut-${komut}`, grup: 'komutlar', etiket, oneri: false, alanlar: [etiket, 'sahne', ...ek], eylem: { tur: 'komut', komut } }
  );
  return [
    sahneAcik ? k('sahne-kapat', 'Sahneyi kapat', '3B') : k('sahne-ac', 'Sahneyi aç', '3B'),
    k('ana-ofis', 'Sahne: Ana ofis'),
    k('ortak-alanlar', 'Sahne: Ortak alanlar'),
    aksam ? k('gunduz', 'Sahne: Gündüz') : k('aksam', 'Sahne: Akşam'),
    k('sinema', 'Sahne: Sinema kipi'),
  ];
}

/** Paletin tüm satırları; palet açıkken bir kez kurulur. */
export function dizinKur(g: DizinGirdisi): PaletOgesi[] {
  const ogeler = sekmeOgeleri();
  // Uzak envanter depoları adsız, opak kimlikle (`gh:…`) gelir: okunur etiket ve adla arama olmadığından dizine girmez.
  const projeler = (g.sahne?.projeler ?? []).filter((p) => p.uzak !== true).sort((a, b) => DURUM_SIRASI[a.durum] - DURUM_SIRASI[b.durum]);
  for (const p of projeler) {
    const kurum = kurumAdi(g.kurumlar, p.kurum);
    ogeler.push({
      id: `proje-${guvenli(p.id)}`, grup: 'projeler', etiket: p.ad ?? p.id, ek: kurum, rozet: DURUM_ROZETI[p.durum],
      soluk: p.durum !== 'aktif' && p.durum !== 'gecici', oneri: p.durum === 'aktif' || p.durum === 'gecici',
      alanlar: [p.ad, p.id, kurum, DURUM_ADI[p.durum]], eylem: { tur: 'proje', projeId: p.id },
    });
  }
  for (const k of g.kurumlar) {
    ogeler.push({ id: `kurum-${guvenli(k.id)}`, grup: 'kurumlar', etiket: k.ad, oneri: false, alanlar: [k.ad, k.id], eylem: { tur: 'kurum', kurumId: k.id } });
  }
  const odaAdlari = new Map((g.sahne?.odalar ?? []).map((o) => [o.id, o.ad]));
  if (g.calisanlar) {
    for (const c of g.sahne?.calisanlar ?? []) {
      if (c.tur === 'yonetim') continue;
      const oda = odaAdlari.get(c.oda);
      ogeler.push({
        id: `calisan-${guvenli(c.id)}`, grup: 'calisanlar', etiket: c.id, ek: oda, oneri: false,
        alanlar: [c.id, oda], eylem: { tur: 'calisan', calisanId: c.id },
      });
    }
  }
  for (const o of g.sahne?.odalar ?? []) {
    const kurum = o.kurum === undefined ? 'Ortak' : kurumAdi(g.kurumlar, o.kurum);
    ogeler.push({
      id: `oda-${guvenli(o.id)}`, grup: 'odalar', etiket: o.ad, ek: kurum, oneri: false,
      alanlar: [o.ad, o.id, kurum], eylem: { tur: 'oda', kurumId: o.kurum ?? null },
    });
  }
  ogeler.push(...komutOgeleri(g.sahneAcik, g.aksam));
  return ogeler;
}

const KELIME_SINIRI = /[\s›·:/._-]/;

/** 0 tam önek, 1 her sözcük bir kelime başında, 2 alt dize; eşleşmezse null. */
export function eslesmePuani(sorgu: string, oge: Pick<PaletOgesi, 'etiket' | 'alanlar'>): number | null {
  const sozcukler = aramaSozcukleri(sorgu);
  if (sozcukler.length === 0) return 2;
  const saman = aramaKatla(oge.alanlar.filter((a) => a !== null && a !== undefined && a !== '').join(' '));
  if (!sozcukler.every((s) => saman.includes(s))) return null;
  const onek = sozcukler.join(' ');
  const birincil = oge.alanlar.find((a) => a !== null && a !== undefined && a !== '');
  if (aramaKatla(oge.etiket).startsWith(onek) || aramaKatla(String(birincil ?? '')).startsWith(onek)) return 0;
  const kelimeBasinda = (s: string): boolean => {
    for (let i = saman.indexOf(s); i !== -1; i = saman.indexOf(s, i + 1)) {
      if (i === 0 || KELIME_SINIRI.test(saman[i - 1] ?? '')) return true;
    }
    return false;
  };
  return sozcukler.every(kelimeBasinda) ? 1 : 2;
}

export interface PaletBolumu {
  readonly grup: PaletGrubu;
  readonly ad: string;
  readonly ogeler: readonly PaletOgesi[];
}

/**
 * Sorguya göre gruplu sonuç. Boş sorguda yalnız öneriler (sekmeler, aktif/geçici projeler). Grup içinde puan,
 * eşitlikte dizin sırası (projelerde durum sırası); gruplar en iyi puanlarına göre, eşitlikte sabit sırada.
 */
export function paletSuz(dizin: readonly PaletOgesi[], sorgu: string, enCok = EN_COK_SATIR): PaletBolumu[] {
  const bos = aramaSozcukleri(sorgu).length === 0;
  const puanli: { oge: PaletOgesi; puan: number; sira: number }[] = [];
  dizin.forEach((oge, sira) => {
    if (bos) {
      if (oge.oneri) puanli.push({ oge, puan: 2, sira });
      return;
    }
    const puan = eslesmePuani(sorgu, oge);
    if (puan !== null) puanli.push({ oge, puan, sira });
  });
  const gruplar = GRUP_SIRASI.map((grup) => ({
    grup,
    satirlar: puanli.filter((p) => p.oge.grup === grup).sort((a, b) => a.puan - b.puan || a.sira - b.sira),
  })).filter((g) => g.satirlar.length > 0);
  if (!bos) gruplar.sort((a, b) => (a.satirlar[0]?.puan ?? 2) - (b.satirlar[0]?.puan ?? 2));
  const sonuc: PaletBolumu[] = [];
  let kalan = enCok;
  for (const g of gruplar) {
    if (kalan <= 0) break;
    const ogeler = g.satirlar.slice(0, kalan).map((p) => p.oge);
    kalan -= ogeler.length;
    sonuc.push({ grup: g.grup, ad: GRUP_ADLARI[g.grup], ogeler });
  }
  return sonuc;
}

/** Gezinme için düz sıra. */
export function duzListe(bolumler: readonly PaletBolumu[]): PaletOgesi[] {
  return bolumler.flatMap((b) => b.ogeler);
}

// Terminal görünümü grupları: aynı projenin (ya da kişisel konunun) Claude ve kabuk sekmeleri tek grupta.
// Chrome sekme grupları gibi: tek grup açık, diğerleri daralmış çip. Saf mantık; React yok.
import type { TerminalHedef } from '@ofis/contracts';

export type SekmeTuru = 'claude' | 'kabuk';

export interface GrupGirdisi {
  termId: string;
  tur: SekmeTuru;
  hedef: TerminalHedef;
  baslik: string;
}

export interface GrupSekmesi extends GrupGirdisi {
  /** Gruptaki tekrarlı başlıklar sayıyla ayrılır ("zsh", "zsh 2"). */
  etiket: string;
}

export interface TerminalGrubu {
  anahtar: string;
  etiket: string;
  sekmeler: readonly GrupSekmesi[];
}

export interface GrupSecimi {
  /** Açık grubun anahtarı. */
  grup: string | null;
  termId: string | null;
  /** Grup başına son seçili sekme: gruba dönünce kaldığı yerden açılır. */
  son: Readonly<Record<string, string>>;
}

export const BOS_SECIM: GrupSecimi = { grup: null, termId: null, son: {} };

export function grupAnahtari(h: TerminalHedef): string {
  return h.tur === 'proje' ? `p:${h.projeId}` : `k:${h.konu.toLowerCase()}`;
}

export function grupEtiketi(h: TerminalHedef): string {
  return h.tur === 'proje' ? h.ad : `Kişisel: ${h.konu}`;
}

/** Gruplar ilk görülme sırasıyla; grup içinde Claude önce, sonra kabuk (kendi içinde sıra korunur). */
export function grupla(girdiler: readonly GrupGirdisi[]): TerminalGrubu[] {
  const kovalar = new Map<string, { hedef: TerminalHedef; sekmeler: GrupGirdisi[] }>();
  for (const g of girdiler) {
    const a = grupAnahtari(g.hedef);
    const kova = kovalar.get(a);
    if (kova === undefined) kovalar.set(a, { hedef: g.hedef, sekmeler: [g] });
    else kova.sekmeler.push(g);
  }
  return [...kovalar].map(([anahtar, kova]) => {
    const sirali = [...kova.sekmeler.filter((s) => s.tur === 'claude'), ...kova.sekmeler.filter((s) => s.tur === 'kabuk')];
    const sayac = new Map<string, number>();
    const sekmeler = sirali.map((s) => {
      const n = (sayac.get(s.baslik) ?? 0) + 1;
      sayac.set(s.baslik, n);
      return { ...s, etiket: n === 1 ? s.baslik : `${s.baslik} ${n}` };
    });
    return { anahtar, etiket: grupEtiketi(kova.hedef), sekmeler };
  });
}

const grubuBul = (gruplar: readonly TerminalGrubu[], termId: string | null) =>
  termId === null ? undefined : gruplar.find((g) => g.sekmeler.some((t) => t.termId === termId));

export function secimAta(s: GrupSecimi, grup: string, termId: string): GrupSecimi {
  return { grup, termId, son: { ...s.son, [grup]: termId } };
}

/**
 * Seçimi listeyle tutarlı kılar (sekme kapandı, yeni sekme geldi): geçerli sekme korunur ve grubu açılır;
 * yoksa `tercih` (ör. kancadaki seçili sekme), o da yoksa açık grubun (yoksa ilk grubun) ilk sekmesi.
 */
export function secimiDuzelt(s: GrupSecimi, gruplar: readonly TerminalGrubu[], tercih: string | null = null): GrupSecimi {
  if (gruplar.length === 0) return s.grup === null && s.termId === null ? s : BOS_SECIM;
  const g = grubuBul(gruplar, s.termId);
  if (g !== undefined) return g.anahtar === s.grup ? s : { ...s, grup: g.anahtar };
  const t = grubuBul(gruplar, tercih);
  if (t !== undefined && tercih !== null) return secimAta(s, t.anahtar, tercih);
  const a = gruplar.find((x) => x.anahtar === s.grup) ?? gruplar[0];
  const ilk = a?.sekmeler.find((x) => x.termId === s.son[a.anahtar]) ?? a?.sekmeler[0];
  return a === undefined || ilk === undefined ? BOS_SECIM : secimAta(s, a.anahtar, ilk.termId);
}

/** Gruba tıklama: o grup açılır (diğerleri daralır), grubun son seçili sekmesi öne gelir. */
export function grubuAc(s: GrupSecimi, gruplar: readonly TerminalGrubu[], anahtar: string): GrupSecimi {
  const g = gruplar.find((x) => x.anahtar === anahtar);
  if (g === undefined) return s;
  if (s.grup === anahtar && grubuBul(gruplar, s.termId)?.anahtar === anahtar) return s;
  const hedef = g.sekmeler.find((x) => x.termId === s.son[anahtar]) ?? g.sekmeler[0];
  return hedef === undefined ? s : secimAta(s, anahtar, hedef.termId);
}

/** Sekme seçimi kendi grubunu açar. */
export function sekmeyiSec(s: GrupSecimi, gruplar: readonly TerminalGrubu[], termId: string): GrupSecimi {
  const g = grubuBul(gruplar, termId);
  return g === undefined ? s : secimAta(s, g.anahtar, termId);
}

/** Kayıt modunda etiketler hedef/başlık sızdırmaz. */
export const gizliGrupEtiketi = (i: number) => `Grup ${i + 1}`;
export const gizliSekmeEtiketi = (i: number) => `Terminal ${i + 1}`;

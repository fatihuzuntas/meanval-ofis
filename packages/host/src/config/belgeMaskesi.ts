import { isDeepStrictEqual } from 'node:util';
import { isAlias, isMap, isNode, isScalar, isSeq, type Document, type Node } from 'yaml';

type BelgeYolu = ReadonlyArray<string | number>;

function nesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

export function dugumuGuncelle(doc: Document, yol: BelgeYolu, deger: unknown): void {
  const mevcut = doc.getIn(yol, true);
  const yeni = doc.createNode(deger);
  if (isScalar(mevcut) && isScalar(yeni)) {
    mevcut.value = yeni.value;
    return;
  }
  if (isNode(mevcut)) {
    if (mevcut.comment !== undefined) yeni.comment = mevcut.comment;
    if (mevcut.commentBefore !== undefined) yeni.commentBefore = mevcut.commentBefore;
    if (mevcut.spaceBefore !== undefined) yeni.spaceBefore = mevcut.spaceBefore;
  }
  doc.setIn(yol, yeni);
}

function ogeEslesirMi(eski: unknown, yeni: unknown): boolean {
  if (nesneMi(eski) && nesneMi(yeni) && typeof yeni.id === 'string') return eski.id === yeni.id;
  return isDeepStrictEqual(eski, yeni);
}

function belgeyiMaskele(doc: Document, yol: BelgeYolu, eski: unknown, yeni: unknown): void {
  if (isDeepStrictEqual(eski, yeni)) return;
  const dugum = yol.length === 0 ? doc.contents : doc.getIn(yol, true);
  if (isMap(dugum) && nesneMi(eski) && nesneMi(yeni)) {
    for (const [anahtar, deger] of Object.entries(yeni)) {
      belgeyiMaskele(doc, [...yol, anahtar], Object.hasOwn(eski, anahtar) ? eski[anahtar] : undefined, deger);
    }
    for (const anahtar of Object.keys(eski)) {
      if (!Object.hasOwn(yeni, anahtar)) dugum.delete(anahtar);
    }
    return;
  }
  if (isSeq<Node>(dugum) && Array.isArray(eski) && Array.isArray(yeni)) {
    const kullanilan = new Set<number>();
    dugum.items = yeni.map((deger: unknown) => {
      const sira = eski.findIndex((oge: unknown, i) => !kullanilan.has(i) && ogeEslesirMi(oge, deger));
      if (sira < 0) return doc.createNode(deger);
      kullanilan.add(sira);
      belgeyiMaskele(doc, [...yol, sira], eski[sira], deger);
      return dugum.items[sira] ?? doc.createNode(deger);
    });
    return;
  }
  dugumuGuncelle(doc, yol, yeni);
}

function takmaAdlariCoz(doc: Document, yol: BelgeYolu, deger: unknown): void {
  if (isAlias(doc.getIn(yol, true))) {
    dugumuGuncelle(doc, yol, deger);
  } else if (Array.isArray(deger)) {
    deger.forEach((oge: unknown, sira) => takmaAdlariCoz(doc, [...yol, sira], oge));
  } else if (nesneMi(deger)) {
    for (const [anahtar, oge] of Object.entries(deger)) takmaAdlariCoz(doc, [...yol, anahtar], oge);
  }
}

export function maskeliBelgeHazirla(doc: Document, hedef: unknown): Document | null {
  const onceki: unknown = doc.toJS();
  const kopya = doc.clone();
  belgeyiMaskele(doc, [], onceki, hedef);
  try {
    if (isDeepStrictEqual(doc.toJS(), hedef)) return doc;
  } catch {
    // Maskelenen bir çapa silindiyse takma adları özgün değerleriyle çöz.
  }
  takmaAdlariCoz(kopya, [], onceki);
  belgeyiMaskele(kopya, [], onceki, hedef);
  return isDeepStrictEqual(kopya.toJS(), hedef) ? kopya : null;
}

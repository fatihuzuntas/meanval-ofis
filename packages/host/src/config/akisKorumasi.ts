// Tek satırlık akış blokları ({...}, [...]) yazımda kaynaktaki biçimiyle kalır (canlı tur bulgu 13).
// yaml kütüphanesi 80 karakteri aşan akış bloğunu çok satıra açar, iç dolguyu ve hizalama boşluğunu
// tek biçime indirir. Dokunulmayan blok kaynak metniyle, değişen blok tek satırda ve kaynak dolgusuyla yazılır.
import { isDeepStrictEqual } from 'node:util';
import { parseDocument, visit, type Document, type YAMLMap } from 'yaml';

type Baglam = Parameters<YAMLMap['toString']>[0];

function jsonu(dugum: { toJSON(): unknown }): { deger: unknown } | null {
  try {
    return { deger: dugum.toJSON() };
  } catch {
    return null;
  }
}

function kaynakDegeri(metin: string): { deger: unknown } | null {
  const belge = parseDocument(metin);
  if (belge.errors.length > 0) return null;
  try {
    return { deger: belge.toJS() };
  } catch {
    return null;
  }
}

/** Değer öncesi hizalama boşluğu (`anahtar:   {` ya da `-   {`): yazıcının koyduğu tek boşluk dışındaki kısım. */
function hizalamaEki(kaynak: string, bas: number): string {
  let i = bas - 1;
  while (i >= 0 && kaynak[i] === ' ') i--;
  const isaret = kaynak[i];
  return isaret === ':' || isaret === '-' ? kaynak.slice(i + 2, bas) : '';
}

/** Düzenleyiciden önce çağrılır; `kaynak`, belgenin ayrıştırıldığı metindir. */
export function akisBloklariniKoru(doc: Document, kaynak: string): void {
  visit(doc, {
    Collection(_, dugum) {
      const aralik = dugum.range;
      if (!dugum.flow || !aralik) return;
      const metin = kaynak.slice(aralik[0], aralik[1]);
      if (metin.includes('\n') || !/^[[{].*[\]}]$/.test(metin)) return;
      const ilk = jsonu(dugum);
      const kaynaktan = kaynakDegeri(metin);
      const korunur = ilk !== null && kaynaktan !== null && isDeepStrictEqual(ilk.deger, kaynaktan.deger);
      const dolgu = /^[[{] /.test(metin) ? ' ' : '';
      const ek = dugum.anchor === undefined && dugum.tag === undefined ? hizalamaEki(kaynak, aralik[0]) : '';
      const asil = dugum.toString.bind(dugum);
      dugum.toString = (ctx?: Baglam, onComment?: () => void, onChompKeep?: () => void): string => {
        if (ctx === undefined) return asil(ctx, onComment, onChompKeep);
        const simdi = jsonu(dugum);
        if (korunur && ilk !== null && simdi !== null && isDeepStrictEqual(simdi.deger, ilk.deger)) return ek + metin;
        const tekSatir = { ...ctx, flowCollectionPadding: dolgu, options: { ...ctx.options, lineWidth: 0 } };
        return ek + asil(tekSatir, onComment, onChompKeep);
      };
    },
  });
}

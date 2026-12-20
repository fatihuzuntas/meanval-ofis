// Sözcükle yazılan sayılar için tokenizer (kara liste değil). Metin küçük harfe indirilmiş, ı→i katlanmış olmalı.
// Token tamamen sayı morfemlerinden ("onbeşbin", "yirmibes") ve kapalı listedeki hâl/iyelik ekinden oluşuyorsa sayıdır.
// Güçlü token (iki+ morfem ya da çarpan) her yerde, zayıf token (tek morfem: "bir", "beşe") yalnız finans bağlamında
// ya da başka sayı/maske bitişiğinde maskelenir.

/** Ünlü uyumu sınıfı: e (e,i) · o (ö,ü) · a (a,ı) · u (o,u). */
type Uyum = 'e' | 'o' | 'a' | 'u';
interface Morfem { k: string; uyum: Uyum; carpan?: true; yumusak?: true; onlu?: true }

const m = (uyum: Uyum, ek: Partial<Morfem>, ...kokler: string[]): Morfem[] => kokler.map((k) => ({ k, uyum, ...ek }));
const MORFEMLER: readonly Morfem[] = [
  ...m('e', {}, 'bir', 'iki', 'beş', 'bes', 'yedi', 'sekiz', 'çeyrek', 'ceyrek'),
  ...m('o', {}, 'üç', 'uç', 'üc', 'uc', 'dört', 'dort'),
  ...m('a', {}, 'alti', 'yarim', 'sifir'),
  ...m('u', {}, 'dokuz', 'on', 'buçuk', 'bucuk'),
  // Onlu sayılar çoğul alır ("otuzlarda"); "onlar" zamir olarak kalır.
  ...m('e', { onlu: true }, 'yirmi', 'elli', 'yetmiş', 'yetmis', 'seksen'),
  ...m('a', { onlu: true }, 'kirk', 'altmiş', 'altmis', 'doksan'),
  ...m('u', { onlu: true }, 'otuz'),
  ...m('e', { carpan: true }, 'bin'),
  ...m('o', { carpan: true }, 'yüz', 'yuz'),
  ...m('a', { carpan: true }, 'milyar'),
  ...m('u', { carpan: true }, 'milyon'),
  // Ünsüz yumuşaması: yalnız ünlüyle başlayan ek alır ("dörde", "buçuğa").
  ...m('o', { yumusak: true }, 'dörd', 'dord'),
  ...m('u', { yumusak: true }, 'buçuğ', 'bucug'),
  ...m('e', { yumusak: true }, 'çeyreğ', 'ceyreg'),
];

const A: Readonly<Record<Uyum, readonly string[]>> = { e: ['e'], o: ['e'], a: ['a'], u: ['a'] };
const I: Readonly<Record<Uyum, readonly string[]>> = { e: ['i'], o: ['ü', 'u'], a: ['i'], u: ['u'] };
const UNSUZDEN = ['A', 'I', 'In', 'DA', 'DAn', 'Ar', 'InA', 'InI', 'InDA', 'InDAn', 'lIk', 'lIğI', 'lIğA', 'lIgI', 'lIgA'];
const UNLUDEN = ['yA', 'yI', 'nIn', 'DA', 'DAn', 'şAr', 'sAr', 'sI', 'sInA', 'sInI', 'sInDA', 'sInDAn', 'sInIn', 'lIk', 'lIğI', 'lIğA'];
/** Çoğul yalnız çarpanda ve onlu sayıda ("binlerce", "yüzler"); "onlar" zamir olarak kalır. */
const CARPANDAN = ['lAr', 'lArI', 'lArA', 'lArDA', 'lArcA'];

function acil(sablon: string, u: Uyum): string[] {
  let sonuc = [''];
  for (const h of sablon) {
    const secenek = h === 'A' ? A[u] : h === 'I' ? I[u] : h === 'D' ? ['d', 't'] : [h];
    sonuc = sonuc.flatMap((s) => secenek.map((x) => s + x));
  }
  return sonuc;
}

const EKLER = new Map<Morfem, ReadonlySet<string>>(MORFEMLER.map((mo) => {
  const unlu = /[aeiıoöuü]$/u.test(mo.k);
  const sablonlar = [...(unlu ? UNLUDEN : UNSUZDEN), ...(mo.carpan || mo.onlu ? CARPANDAN : [])];
  const ekler = sablonlar.flatMap((s) => acil(s, mo.uyum)).filter((e) => !mo.yumusak || /^[aeiıoöuü]/u.test(e));
  return [mo, new Set(ekler)];
}));

interface Cozum { morfem: number; carpan: boolean }

/** Token'ı morfem + kapalı ek olarak çözer; çözülmezse undefined. */
export function sayiSozcuguCoz(token: string, bas = 0, morfem = 0, carpan = false): Cozum | undefined {
  for (const mo of MORFEMLER) {
    if (!token.startsWith(mo.k, bas)) continue;
    const son = bas + mo.k.length;
    const c = carpan || mo.carpan === true;
    const kalan = token.slice(son);
    if ((kalan === '' && !mo.yumusak) || EKLER.get(mo)?.has(kalan)) return { morfem: morfem + 1, carpan: c };
    if (!mo.yumusak) {
      const devam = sayiSozcuguCoz(token, son, morfem + 1, c);
      if (devam) return devam;
    }
  }
  return undefined;
}

/** Sayı anlamı taşımayan kalıplar: finans bağlamı yoksa token sayılmaz. */
const KALIPLAR = /(?<!\p{L})(?:(?:yüz|yuz)[^\S\n]+(?:yüze|yuze)|bire[^\S\n]+bir)(?!\p{L})/gu;
/** Çarpanlı ama çoğunlukla "neden" anlamında: yalnız finans bağlamında ya da bitişikte ("bu yüzden"). */
const ZAYIF = new Set(['yüzden', 'yuzden', 'yüzünden', 'yuzunden']);
const TOKEN = /\p{L}+(?:['’]\p{L}+)?/gu;
/** Bitişik sayı ayracı: boşluk/satır sonu, tek tire, nokta ya da alt çizgi, "küsur". */
const ARA = /^\s*(?:[-–—_.]\s*|(?:küsur|kusur|küsür)\s+)?$/u;
/** Önceden maskelenmiş aralık işareti (maske.ts); satır içi boşlukla bitişik mi. */
const ISARET = '\u0001';
const maskeBitisik = (once: string, sonra: string) =>
  once.replace(/[^\S\n]+$/u, '').endsWith(ISARET) || sonra.replace(/^[^\S\n]+/u, '').startsWith(ISARET);

/** Sayıya bitişik para birimi ("ellibintl", "kırkbeşliraya"). */
const PARA_EKI = /^(?:tl|try|usd|eur|gbp|lira|dolar|euro|avro|sterlin|kuruş|kurus)\p{L}*$/u;
const SERBEST_CARPAN = /(?:bin|milyon|milyar)$/u;
/** Çarpanla başlayan sayı olmayan sözcükler ("bina", "binici", "milyoner"). */
const SERBEST_DEGIL = /^(?:a|ici|er)/u;
const ROMA = /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/u;
const ROMA_DEGIL = new Set(['mi', 'di', 'ci', 'li']);

/** guclu: her yerde · zayif: finans/bayrak/bitişik · belirsiz: finans/bitişik · serbest ("binmiş"), roma ("xlv"): yalnız sayı bitişiğinde. */
type Tur = 'guclu' | 'zayif' | 'belirsiz' | 'serbest' | 'roma';

function tokenTuru(govde: string): Tur | undefined {
  const cozum = sayiSozcuguCoz(govde);
  if (cozum) return ZAYIF.has(govde) ? 'belirsiz' : cozum.morfem > 1 || cozum.carpan ? 'guclu' : 'zayif';
  for (let j = govde.length - 1; j > 0; j--) {
    const on = govde.slice(0, j), kalan = govde.slice(j);
    const c = sayiSozcuguCoz(on);
    if (!c) continue;
    if (PARA_EKI.test(kalan)) return 'guclu';
    // Çarpan + kapalı liste dışı ek ("binle", "milyonmuş"): bileşik gövde güçlü, tek çarpan yalnız bitişikte.
    if (SERBEST_CARPAN.test(on) && !SERBEST_DEGIL.test(kalan)) return c.morfem > 1 ? 'guclu' : 'serbest';
  }
  return govde.length > 0 && ROMA.test(govde) && !ROMA_DEGIL.has(govde) ? 'roma' : undefined;
}

interface Token { bas: number; son: number; tur: Tur }

/**
 * Maskelenecek sayı sözcüğü aralıkları. `finansta(i)`: i konumu finans bağlamlı cümlede mi.
 * `zayifDa`: zayıf token bağlamsız da maskelenir (fiyat henüz yok ya da önceki mesaj finans).
 */
export function sayiSozcukAraliklari(ara: string, finansta: (i: number) => boolean, zayifDa = false): [number, number][] {
  const kalip = [...ara.matchAll(KALIPLAR)].map((k) => [k.index, k.index + k[0].length] as const);
  const tokenlar: Token[] = [];
  for (const t of ara.matchAll(TOKEN)) {
    const tur = tokenTuru(t[0].split(/['’]/u)[0] ?? '');
    if (!tur) continue;
    const bas = t.index, son = bas + t[0].length;
    if (!finansta(bas) && kalip.some(([b, s]) => bas >= b && son <= s)) continue;
    tokenlar.push({ bas, son, tur });
  }
  return tokenlar.filter((t, i) => {
    if (t.tur === 'guclu' || (t.tur === 'zayif' && (zayifDa || finansta(t.bas))) || (t.tur === 'belirsiz' && finansta(t.bas))) return true;
    if (maskeBitisik(ara.slice(0, t.bas), ara.slice(t.son))) return true;
    const komsular = [tokenlar[i - 1], tokenlar[i + 1]].filter((k): k is Token =>
      k !== undefined && ARA.test(k.son <= t.bas ? ara.slice(k.son, t.bas) : ara.slice(t.son, k.bas)));
    if (t.tur === 'serbest') return komsular.some((k) => k.tur !== 'roma' && k.tur !== 'serbest');
    return komsular.some((k) => k.tur !== 'roma');
  }).map((t) => [t.bas, t.son]);
}

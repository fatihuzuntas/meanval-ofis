// Varsayılan red tutar maskesi: metin NFKC ile normalleşir; tarih ve telefon biçimi dışındaki her Unicode rakam
// dizisi (`\p{N}`: ek, çarpan, ondalık, birim dahil), her para sembolü (`\p{Sc}`) ve para birimi adı/kodu ile
// sözcükle yazılan sayılar (sayiSozcukleri.ts tokenizer'ı) `[tutar gizli]` olur.
// Finans bağlamı dışındaki ay adlı tarih, saat, süre, e-posta ve alan adı korunur (maskeIstisna.ts).
import { FINANS_BAGLAMI, istisnaAraliklari, korumaGecerli } from './maskeIstisna.js';
import { sayiSozcukAraliklari } from './sayiSozcukleri.js';

export const TUTAR_GIZLI = '[tutar gizli]';

const L = String.raw`\p{L}`;
/** Satır içi boşluk: desen satır aşmaz (mesaj mesaj ya da toplu maskelemek aynı sonucu verir). */
const B = String.raw`[^\S\n]`;
const EK = String.raw`(?:['’]${L}+)?`;
const PARA_ADI = '(?:tl|try|lira|usd|dolar|eur|euro|avro|gbp|sterlin|kuruş|kurus)';
const BIRIM = String.raw`(?:${PARA_ADI}|\p{Sc})`;
const CARPAN = '(?:bin|milyon|milyar)';
/** Rakam dizisi: binlik/ondalık ayraç ve boşluklu üçlü grup tek dizi sayılır. */
const RAKAM = String.raw`\p{N}+(?:[.,]\p{N}+|${B}\p{N}{3}(?!\p{N}))*`;
const ONEK = String.raw`(?:(?:\p{Sc}|%|(?<!${L})(?:tl|try|usd|eur|gbp|yüzde|yuzde)(?!${L}))${B}*)?`;
const SON = String.raw`(?:${L}*${EK})(?:${B}*(?:${CARPAN}${L}*${EK}|k(?!${L})${EK}))?(?:${B}*${BIRIM}${L}*${EK})?`;
/** Tek başına para adı yalnız kapalı ek listesiyle ("liraya", "dolardan"); kod eksiz. "Eurosoft", "TLS" para değil. */
const PARA_ADI_EKI = String.raw`(?:y?[aeiuü]|y?[iuü]n|n[iuü]n|s[iuü](?:n(?:[aeiuü]|d[ae]n?))?|[dt][ae]n?|l[iuü][kğg][aeiuü]?|l[ae]r(?:[aei]|d[ae]n?)?)?`;
const TEK_PARA = String.raw`(?:(?:lira|dolar|euro|avro|sterlin|kuruş|kurus)${PARA_ADI_EKI}|tl|try|usd|eur|gbp)`;
/** Hitaplı kişi adı ("Lira Hanım") para adı sayılmaz. */
const HITAP = String.raw`(?!${B}+(?:hanim|bey)(?!${L}))`;

const MASKELER: readonly RegExp[] = [
  new RegExp(`${ONEK}${RAKAM}${SON}`, 'gu'),
  // Tek başına para sembolü ya da para birimi adı/kodu ("Ödeme birimi €").
  new RegExp(String.raw`\p{Sc}|(?<!${L})${TEK_PARA}(?!${L})${EK}${HITAP}`, 'gu'),
];
const BAGLAM = new RegExp(FINANS_BAGLAMI, 'u');
const CUMLE_SINIRI = /[!?;\n]|\.(?=\s|$)/gu;

const GUN = '(?:0?[1-9]|[12]\\d|3[01])';
const AY = '(?:0?[1-9]|1[0-2])';
/** Korunan biçimler: YYYY-AA-GG, GG.AA.YYYY, GG/AA(/YYYY), Türkiye telefonu. */
const KORUNANLAR: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\p{N}.,/-])(?:\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|${GUN}\.${AY}\.\d{4}|${GUN}/${AY}(?:/\d{4})?)(?![\p{N}.,/-]*\p{N})`, 'gu'),
  /(?<![\p{N}+])(?:(?:\+|00)?90(?:[^\S\n]|-)?)?(?:\(0?[2-5]\d{2}\)|0?[2-5]\d{2})(?:[^\S\n]|-)?\d{3}(?:[^\S\n]|-)?\d{2}(?:[^\S\n]|-)?\d{2}(?![\p{N}.,]*\p{N})/gu,
];

/** Türkçe küçük harf, ı→i katlanır ("ELLI BIN", "FIYAT"); uzunluğu değişen karakter olduğu gibi kalır (konumlar hizalı). */
function kucult(metin: string): string {
  return Array.from(metin, (c) => {
    const k = c.toLocaleLowerCase('tr');
    return k.length === c.length ? k.replace('ı', 'i') : c;
  }).join('');
}

/** NFKC (tam genişlik rakam/harf → ASCII); \p{Nl}/\p{No} karakterleri ("Ⅻ", "½") harfe dönmesin diye olduğu gibi kalır. */
function normallestir(metin: string): string {
  return metin.replace(/[^\p{Nl}\p{No}]+/gu, (p) => p.normalize('NFKC'));
}

const ortule = (s: string, bas: number, son: number, c: string) => s.slice(0, bas) + c.repeat(son - bas) + s.slice(son);

/** Konumun cümlesi ya da bir önceki cümle finans bağlamlı mı ("Fiyat? Kırk."); para sembolü maskelenmeden önce kurulur. */
function finansBaglami(ara: string): (i: number) => boolean {
  const cumleler: { son: number; finans: boolean }[] = [];
  let bas = 0;
  for (const s of [...ara.matchAll(CUMLE_SINIRI), undefined]) {
    const son = s === undefined ? ara.length : s.index;
    // Art arda sınırın ürettiği boş cümle sayılmaz ("Fiyat?! Kırk", "Fiyat?\nKırk").
    if (/[\p{L}\p{N}]/u.test(ara.slice(bas, son))) cumleler.push({ son, finans: BAGLAM.test(ara.slice(bas, son)) });
    bas = son + 1;
  }
  return (i) => {
    const k = cumleler.findIndex((c) => i <= c.son);
    return cumleler[k]?.finans === true || cumleler[k - 1]?.finans === true;
  };
}

/** Metin (geniş listeye göre) finans bağlamı taşıyor mu; "zayıf token" bayrağı için (talimat.ts). */
export const finansMetni = (metin: string): boolean => BAGLAM.test(kucult(normallestir(metin)));

export interface MaskeSecenegi {
  /** Tek morfemli sayı sözcüğü ("elli", "bir") bağlamsız da maskelenir. */
  zayifDa?: boolean;
}

/** Serbest metinde tarih/telefon/istisna dışındaki tutar, sayı ve para ifadelerini `[tutar gizli]` ile değiştirir. */
export function tutarMaskele(ham: string, secenek: MaskeSecenegi = {}): string {
  const metin = normallestir(ham);
  let ara = kucult(metin);
  KORUNANLAR.forEach((k, i) => {
    for (const m of [...ara.matchAll(k)]) {
      // Telefon ve yılsız GG/AA ("1/2 peşin") finans cümlesinde korunmaz.
      const cumleBak = i === 1 || /^\d{1,2}\/\d{1,2}$/u.test(m[0]);
      if (korumaGecerli(ara, m.index, m.index + m[0].length, cumleBak)) ara = ortule(ara, m.index, m.index + m[0].length, '\u0000');
    }
  });
  for (const [bas, son] of istisnaAraliklari(ara)) ara = ortule(ara, bas, son, '\u0000');
  const finansta = finansBaglami(ara);
  const araliklar: [number, number][] = [];
  for (const d of MASKELER) {
    for (const m of ara.matchAll(d)) {
      const bas = m.index;
      araliklar.push([bas, bas + m[0].trimEnd().length]);
      ara = ortule(ara, bas, bas + m[0].length, '\u0001');
    }
  }
  araliklar.push(...sayiSozcukAraliklari(ara, finansta, secenek.zayifDa === true));
  araliklar.sort((a, b) => a[0] - b[0]);
  let sonuc = '';
  let imlec = 0;
  for (const [bas, son] of araliklar) {
    if (bas < imlec) continue;
    const ara2 = metin.slice(imlec, bas);
    // Yalnız aynı satırdaki boşlukla ayrılan parçalar birleşir ("18 bin 500" → tek işaret).
    sonuc += sonuc.endsWith(TUTAR_GIZLI) && /^[^\S\n]*$/.test(ara2) ? '' : ara2 + TUTAR_GIZLI;
    imlec = son;
  }
  return sonuc + metin.slice(imlec);
}

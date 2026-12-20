import { redact } from '@ofis/contracts';
import { TUTAR_GIZLI, tutarMaskele } from '../intake/finans.js';
import { kimlikDesenleriniBul, type KimlikDesenTuru } from './desenler.js';
import { kimlikKatla, type KimlikSozlugu, type KimlikSozlukTuru } from './sozluk.js';

type KimlikTuru = KimlikDesenTuru | KimlikSozlukTuru;
type Aralik = { tur: KimlikTuru; bas: number; son: number };

export interface MaskeliKimlikMetni {
  metin: string;
  esleme: ReadonlyMap<string, string>;
}

const PARCALAYICI = new Intl.Segmenter('tr');
const YER_TUTUCU = /\[(?:MUSTERI|PROJE|REPO|ALAN|URL|EPOSTA|TELEFON|IP)_[A-Z]+\]/gu;
const ONCELIK: Readonly<Record<KimlikTuru, number>> = { URL: 0, EPOSTA: 1, ALAN: 2, TELEFON: 3, IP: 4, MUSTERI: 5, PROJE: 5, REPO: 5 };

/** Katlanmış Türkçe çekim ekleri (kapalı liste): kesmesiz yazılan ek de kimliğin sağ sınırı sayılır. */
const EKLER = [
  'lerinden', 'larindan', 'lerinin', 'larinin', 'lerine', 'larina', 'lerin', 'larin', 'leri', 'lari', 'ler', 'lar',
  'sinden', 'sindan', 'sunden', 'sundan', 'sinin', 'sunun', 'sinde', 'sinda', 'sunde', 'sunda', 'sine', 'sina', 'sune',
  'suna', 'si', 'su', 'nden', 'ndan', 'nde', 'nda', 'den', 'dan', 'ten', 'tan', 'de', 'da', 'te', 'ta', 'nin', 'nun', 'in',
  'un', 'yla', 'yle', 'la', 'le', 'ya', 'ye', 'na', 'ne', 'yi', 'yu', 'ni', 'nu', 'a', 'e', 'i', 'u', 'deki', 'daki',
  'teki', 'taki', 'ki', 'lik', 'luk', 'li', 'lu',
].sort((a, b) => b.length - a.length);
export const TURKCE_EK = `(?:${EKLER.join('|')})`;

function sozlukDeseni(sozluk: KimlikSozlugu): RegExp | null {
  if (sozluk.size === 0) return null;
  const terimler = [...sozluk.keys()].map((t) => t.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/ /gu, '\\s+'));
  // Bakışla tara: kısmen çakışan kimlikler de maskeye girsin; ek maskeye girmez, yalnız sınırı açar.
  return new RegExp(String.raw`(?<![\p{L}\p{N}])(?=(${terimler.join('|')})${TURKCE_EK}?(?![\p{L}\p{N}]))`, 'gu');
}

function* sozlukEslesmeleri(metin: string, sozluk: KimlikSozlugu): Generator<Aralik> {
  const desen = sozlukDeseni(sozluk);
  if (desen === null) return;
  let katli = '';
  const konumlar: { bas: number; son: number }[] = [];
  for (const { segment, index } of PARCALAYICI.segment(metin)) {
    const parca = kimlikKatla(segment);
    katli += parca;
    for (let i = 0; i < parca.length; i++) konumlar.push({ bas: index, son: index + segment.length });
  }
  for (const eslesme of katli.matchAll(desen)) {
    const deger = eslesme[1];
    if (deger === undefined) continue;
    const tur = sozluk.get(deger.replace(/\s+/gu, ' '));
    const bas = konumlar[eslesme.index]?.bas;
    const son = konumlar[eslesme.index + deger.length - 1]?.son;
    if (tur !== undefined && bas !== undefined && son !== undefined) yield { tur, bas, son };
  }
}

function araliklariBirlestir(girdi: Aralik[]): Aralik[] {
  const sonuc: Aralik[] = [];
  for (const aralik of girdi.sort((a, b) => a.bas - b.bas || b.son - a.son)) {
    const onceki = sonuc.at(-1);
    if (onceki === undefined || onceki.son <= aralik.bas) {
      sonuc.push(aralik);
      continue;
    }
    onceki.son = Math.max(onceki.son, aralik.son);
    if (ONCELIK[aralik.tur] < ONCELIK[onceki.tur]) onceki.tur = aralik.tur;
  }
  return sonuc;
}

function harfSirasi(sira: number): string {
  let sonuc = '';
  for (let n = sira; n > 0; n = Math.floor((n - 1) / 26)) sonuc = String.fromCharCode(65 + (n - 1) % 26) + sonuc;
  return sonuc;
}

function eslemeAnahtari(tur: KimlikTuru, deger: string): string {
  if (tur === 'URL' || tur === 'IP') return deger;
  if (tur === 'TELEFON') return deger.replace(/\D/gu, '').replace(/^00/u, '');
  return kimlikKatla(deger).replace(/\s+/gu, ' ');
}

export function kimlikMaskele(ham: string, sozluk: KimlikSozlugu): MaskeliKimlikMetni {
  const metin = redact(ham);
  const esleme = new Map<string, string>();
  const yerTutucular = new Map<string, string>();
  const sayaclar = new Map<KimlikTuru, number>();
  const ayrilmis = new Set([...metin.matchAll(YER_TUTUCU)].map(([isaret]) => isaret));
  const araliklar = araliklariBirlestir([...kimlikDesenleriniBul(metin), ...sozlukEslesmeleri(metin, sozluk)]);
  let sonuc = '';
  let imlec = 0;
  for (const { tur, bas, son } of araliklar) {
    const deger = metin.slice(bas, son);
    const anahtar = `${tur}:${eslemeAnahtari(tur, deger)}`;
    let yerTutucu = yerTutucular.get(anahtar);
    if (yerTutucu === undefined) {
      let sira = sayaclar.get(tur) ?? 0;
      do { yerTutucu = `[${tur}_${harfSirasi(++sira)}]`; } while (ayrilmis.has(yerTutucu));
      sayaclar.set(tur, sira);
      yerTutucular.set(anahtar, yerTutucu);
      esleme.set(yerTutucu, deger);
    }
    sonuc += metin.slice(imlec, bas) + yerTutucu;
    imlec = son;
  }
  // Tarih, süre ve kalan her rakam da gizlenir: model rakam görmez, son kapı da tarihli talebi düşürmez.
  const metinSon = tutarMaskele(sonuc + metin.slice(imlec), { zayifDa: true }).replace(/\p{N}+/gu, TUTAR_GIZLI);
  return { metin: metinSon, esleme };
}

export function geriCevir(metin: string, esleme: MaskeliKimlikMetni['esleme']): string {
  return metin.replace(YER_TUTUCU, (isaret) => esleme.get(isaret) ?? isaret);
}

/** Latin harfle başka yazı sisteminin harfi aynı sözcükte (homoglif: Kiril `А` + `hmet`). */
function karisikYaziVar(metin: string): boolean {
  return metin.split(/[^\p{L}\p{M}]+/u).some((s) => /\p{Script=Latin}/u.test(s) && /[^\p{Script=Latin}\p{M}]/u.test(s));
}

/**
 * Son kapı: rakam, para simgesi, kimlik deseni, sözlük terimi, karışık yazı sistemi ya da (`siki`) seçili müşterinin
 * türevi ayraçsız alt dize olarak geçiyorsa sızıntı. `siki` terimleri `sikiTerimler` çıktısıdır.
 */
export function sizintiVarMi(
  metin: string, sozluk: KimlikSozlugu, esleme?: MaskeliKimlikMetni['esleme'], siki: readonly string[] = [],
): boolean {
  const denetim = metin.replace(YER_TUTUCU, (isaret) => esleme?.has(isaret) === true ? ' ' : isaret)
    .replaceAll(TUTAR_GIZLI, ' ');
  const normal = denetim.normalize('NFKC');
  const sayiVeyaPara = /[\p{N}\p{Sc}]/u;
  if (sayiVeyaPara.test(denetim) || sayiVeyaPara.test(normal) || karisikYaziVar(normal)) return true;
  if (!kimlikDesenleriniBul(normal).next().done || !sozlukEslesmeleri(normal, sozluk).next().done) return true;
  const bitisik = kimlikKatla(normal).replace(/[^\p{L}\p{N}]+/gu, '');
  return siki.some((t) => bitisik.includes(t));
}

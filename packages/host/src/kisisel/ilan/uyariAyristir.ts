// İlan uyarı e-postası ayrıştırıcısı (saf): Kullanıcının seçtiği konu + seçili tek gövde → tekilleştirilmiş ilan kayıtları.
// Gövde düz metin ya da HTML olabilir, quoted-printable ve base64 çözülür (`epostaTemizle`); bayt sınırı dönüşümden önce uygulanır.
// Ağ, model ya da başvuru yok; belirsiz blokta tahmin yapılmaz. `kisisel.ilan.etkin` false kalır.
import { govdeCoz, type GovdeBicimi } from './epostaTemizle.js';
import {
  ilanlariTekillestir, urlNormallestir, type HamIlan, type IlanKaydi, type KaynakRedNedeni, type SirketKaynagi,
} from './uyum.js';

/** Gövdenin işlenen en fazla UTF-8 bayt sayısı. */
export const UYARI_AZAMI_BAYT = 64 * 1024;
/** İşlenen en fazla aday blok (en az bir bağlantı içeren blok). */
export const UYARI_AZAMI_ADAY = 100;
const AZAMI_BASLIK = 200;
const AZAMI_URL = 2048;

export interface UyariGirdisi extends GovdeBicimi {
  /** Kullanıcının seçtiği uyarı konusu; boşsa hiçbir şey ayrıştırılmaz. */
  konu: string;
  /** Ham gövde (aktarım kodlaması çözülmemiş); biçimi `icerikTuru` ve `aktarimKodlamasi` belirler. */
  govde: string;
}

export type BelirsizNedeni = 'baslik_yok' | 'coklu_url' | 'yonlendirme' | 'uzun';

export interface UyariSonucu {
  konu: string;
  /** `ilanOnayServisiKur().onizle` çağrısına doğrudan verilebilir. */
  ilanlar: IlanKaydi[];
  reddedilen: { url: string; neden: KaynakRedNedeni }[];
  yinelenen: number;
  belirsiz: { neden: BelirsizNedeni }[];
  /** Gövde bayt sınırında kesildi; son blok güvenilmez sayılıp atıldı. */
  kesildi: boolean;
  /** Aday sınırı aşıldı; kalan bloklar işlenmedi. */
  adaySiniri: boolean;
}

// Yalnız http(s) adayları alınır; http ve izinsiz alanlar kaynak denetiminde elenir.
const URL_DESENI = /https?:\/\/[^\s<>"'`]+/giu;
// Yalnız adresten oluşan satır (HTML href'i böyle yazılır) bütünüyle alınır: `O'Brien` gibi yollar kesilmez.
const TEK_URL_SATIRI = /^https?:\/\/[^\s<>"`]+$/iu;
const SONDAKI_NOKTALAMA = /[.,;:!?)\]}>]$/u;
const AYRAC_SATIRI = /^[-=_*~•·]{3,}$/u;
const MADDE_ISARETI = /^(?:[-*•·]\s+)/u;
// E-posta altbilgisi (abonelik yönetimi/iptali): ilan değildir, aday sayılmaz.
const ALTBILGI_METNI = /aboneli[ğg]i(?:nizi)?\s+(?:iptal|yönet|sonlandır|durdur)|abonelikten\s+çık|unsubscribe/iu;
const ALTBILGI_YOLU = /^(?:abonelik|unsubscribe|opt-?out|e-?posta-tercih)/iu;

/**
 * Bayt sınırında keser; yarım satır bırakmamak için son satır sonuna geri çekilir. HTML'de etiket sonu
 * (`>`) da güvenli kesim noktasıdır: satır sonsuz tek satırlık gövde tamamlanmış ilanlarını kaybetmez.
 * Base64'te ham satır sonu ilan sınırı değildir: tam sınırda kesilir, yarım dörtlüyü çözücü atar.
 */
function sinirla(govde: string, html: boolean, base64: boolean): { metin: string; kesildi: boolean } {
  // Her UTF-16 birimi en az bir bayt: sınırın bir fazlası kadar birim kodlamak yeter (tüm gövde kopyalanmaz).
  const bas = govde.length > UYARI_AZAMI_BAYT ? govde.slice(0, UYARI_AZAMI_BAYT + 1) : govde;
  const bayt = Buffer.from(bas, 'utf8');
  if (bayt.length <= UYARI_AZAMI_BAYT) return { metin: govde, kesildi: false };
  // Base64 ASCII'dir: sınırın ötesinde yalnız satır sonu/boşluk kalıyorsa gövde tamdır, kesik sayılmaz.
  // Önek ASCII değilse birim ≠ bayt; kuyruk boşlukları da çözücüye gitmez (sınır korunur).
  const on = govde.slice(0, UYARI_AZAMI_BAYT);
  if (base64 && Buffer.byteLength(on, 'utf8') === on.length && /^\s*$/u.test(govde.slice(UYARI_AZAMI_BAYT))) {
    return { metin: on, kesildi: false };
  }
  const parca = bayt.subarray(0, UYARI_AZAMI_BAYT);
  if (base64) return { metin: parca.toString('utf8'), kesildi: true };
  const son = Math.max(parca.lastIndexOf(0x0a), html ? parca.lastIndexOf(0x3e) + 1 : -1);
  return { metin: son <= 0 ? '' : parca.subarray(0, son).toString('utf8'), kesildi: true };
}

/** Boş satır ya da ayraç çizgisiyle ayrılan bloklar; her blok kırpılmış dolu satırlardır. */
function bloklaraBol(metin: string): string[][] {
  const bloklar: string[][] = [];
  let mevcut: string[] = [];
  for (const ham of metin.replace(/\r\n?/g, '\n').split('\n')) {
    const satir = ham.trim();
    if (satir === '' || AYRAC_SATIRI.test(satir)) {
      if (mevcut.length > 0) bloklar.push(mevcut);
      mevcut = [];
      continue;
    }
    mevcut.push(satir);
  }
  if (mevcut.length > 0) bloklar.push(mevcut);
  return bloklar;
}

/** Sondaki noktalama atılır; kapanış parantezi yalnız açılışı yoksa (ör. `…/Analist_(Finans)` korunur). */
function noktalamaAt(url: string): string {
  let u = url;
  while (SONDAKI_NOKTALAMA.test(u)) {
    if (u.endsWith(')') && u.split('(').length >= u.split(')').length) break;
    u = u.slice(0, -1);
  }
  return u;
}

const urlleriBul = (satir: string): string[] => TEK_URL_SATIRI.test(satir)
  ? [noktalamaAt(satir)]
  : [...satir.matchAll(URL_DESENI)].map(m => noktalamaAt(m[0]));

function altbilgiMi(metinler: readonly string[], urller: readonly string[]): boolean {
  if (metinler.some(m => ALTBILGI_METNI.test(m))) return true;
  return urller.some((url) => {
    try {
      return new URL(url).pathname.split('/').some(b => ALTBILGI_YOLU.test(b));
    } catch {
      return false;
    }
  });
}

/** Karşılaştırma anahtarı: ayrıştırılabilirse normal URL, değilse ham metin. */
function karsilastirmaAnahtari(url: string): string {
  try {
    return urlNormallestir(new URL(url));
  } catch {
    return url;
  }
}

/** Sorguda başka bir adres taşıyan bağlantı doğrudan ilan değildir (tıklama izleyici, yönlendirme). */
function yonlendirmeMi(url: string): boolean {
  try {
    const u = new URL(url);
    return [...u.searchParams.values()].some(d => /^\s*(?:https?:)?\/\//iu.test(d));
  } catch {
    return false;
  }
}

type BlokSonucu = { tur: 'aday'; ilan: HamIlan } | { tur: 'belirsiz'; neden: BelirsizNedeni } | { tur: 'yok' };

/** Başlık = ilk bağlantısız satır, URL = bloktaki tek farklı bağlantı; kalan bağlantısız satırlar açıklama. */
function blokCoz(satirlar: readonly string[]): BlokSonucu {
  const urller: string[] = [];
  const metinSatirlari: string[] = [];
  for (const s of satirlar) {
    const bulunan = urlleriBul(s);
    if (bulunan.length === 0) metinSatirlari.push(s.replace(MADDE_ISARETI, ''));
    else urller.push(...bulunan);
  }
  if (urller.length === 0 || altbilgiMi(metinSatirlari, urller)) return { tur: 'yok' };
  const farkli = new Set(urller.map(karsilastirmaAnahtari));
  if (farkli.size !== 1) return { tur: 'belirsiz', neden: 'coklu_url' };
  const [url] = urller;
  const [baslik, ...kalan] = metinSatirlari;
  if (url === undefined || baslik === undefined || baslik === '') return { tur: 'belirsiz', neden: 'baslik_yok' };
  if (url.length > AZAMI_URL || baslik.length > AZAMI_BASLIK) return { tur: 'belirsiz', neden: 'uzun' };
  if (yonlendirmeMi(url)) return { tur: 'belirsiz', neden: 'yonlendirme' };
  return { tur: 'aday', ilan: { url, baslik, aciklama: kalan.join('\n') } };
}

/**
 * Kalan metin blok sınırında bitiyorsa son blok tamamdır. Düz metinde boş satır ya da ayraç yeter
 * (yarım satır `sinirla` ile atıldı); HTML'de `<br>` de satır sonu ürettiğinden iki satır sonu aranır.
 */
function blokSinirindaBiter(metin: string, html: boolean): boolean {
  if (html) return /\n[^\S\n]*\n\s*$/u.test(metin);
  const sonSatir = metin.slice(metin.lastIndexOf('\n') + 1).trim();
  return sonSatir === '' || AYRAC_SATIRI.test(sonSatir);
}

export function uyariAyristir(girdi: UyariGirdisi, sirketler: readonly SirketKaynagi[] = []): UyariSonucu {
  const konu = girdi.konu.trim();
  const sonuc: UyariSonucu = {
    konu, ilanlar: [], reddedilen: [], yinelenen: 0, belirsiz: [], kesildi: false, adaySiniri: false,
  };
  if (konu === '') return sonuc;
  const htmlMi = (girdi.icerikTuru ?? '').split(';')[0]?.trim().toLowerCase() === 'text/html';
  const base64Mi = (girdi.aktarimKodlamasi ?? '').trim().toLowerCase() === 'base64';
  const { metin: ham, kesildi } = sinirla(girdi.govde, htmlMi, base64Mi);
  sonuc.kesildi = kesildi;
  const { metin, html } = govdeCoz(ham, girdi, kesildi);
  const bloklar = bloklaraBol(metin);
  // Kesilen gövdenin son bloğu yarım olabilir; tahmin yerine atılır.
  if (kesildi && !blokSinirindaBiter(metin, html)) bloklar.pop();
  const hamlar: HamIlan[] = [];
  let aday = 0;
  for (const blok of bloklar) {
    const c = blokCoz(blok);
    if (c.tur === 'yok') continue;
    if (aday >= UYARI_AZAMI_ADAY) {
      sonuc.adaySiniri = true;
      break;
    }
    aday += 1;
    if (c.tur === 'belirsiz') sonuc.belirsiz.push({ neden: c.neden });
    else hamlar.push(c.ilan);
  }
  const t = ilanlariTekillestir(hamlar, sirketler);
  sonuc.ilanlar = t.ilanlar;
  sonuc.reddedilen = t.reddedilen;
  sonuc.yinelenen = t.yinelenen;
  return sonuc;
}

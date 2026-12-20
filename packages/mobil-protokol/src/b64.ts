// base64url (dolgusuz) ve bayt yardımcıları; Buffer yok, tarayıcı ve Node'da aynı çalışır.

/** WebCrypto'nun kabul ettiği bayt dizisi (paylaşılmayan ArrayBuffer üstünde). */
export type Baytlar = Uint8Array<ArrayBuffer>;

const ALFABE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const TERS = new Int16Array(128).fill(-1);
for (let i = 0; i < ALFABE.length; i++) TERS[ALFABE.charCodeAt(i)] = i;

export const B64URL_DESENI = /^[A-Za-z0-9_-]*$/;

/** Bayt sayısından dolgusuz base64url uzunluğu. */
export function b64Uzunlugu(baytSayisi: number): number {
  return Math.ceil((baytSayisi * 4) / 3);
}

export function b64e(baytlar: Uint8Array): string {
  let cikti = '';
  let i = 0;
  for (; i + 2 < baytlar.length; i += 3) {
    const n = ((baytlar[i] ?? 0) << 16) | ((baytlar[i + 1] ?? 0) << 8) | (baytlar[i + 2] ?? 0);
    cikti += ALFABE[(n >> 18) & 63]! + ALFABE[(n >> 12) & 63]! + ALFABE[(n >> 6) & 63]! + ALFABE[n & 63]!;
  }
  const kalan = baytlar.length - i;
  if (kalan === 1) {
    const n = (baytlar[i] ?? 0) << 16;
    cikti += ALFABE[(n >> 18) & 63]! + ALFABE[(n >> 12) & 63]!;
  } else if (kalan === 2) {
    const n = ((baytlar[i] ?? 0) << 16) | ((baytlar[i + 1] ?? 0) << 8);
    cikti += ALFABE[(n >> 18) & 63]! + ALFABE[(n >> 12) & 63]! + ALFABE[(n >> 6) & 63]!;
  }
  return cikti;
}

/** Katı çözücü: dolgu, boşluk, yabancı karakter ve kanonik olmayan son bitler reddedilir. */
export function b64d(metin: string): Baytlar {
  if (metin.length % 4 === 1) throw new TypeError('base64url uzunluğu geçersiz');
  const cikti = new Uint8Array(Math.floor((metin.length * 3) / 4));
  let bitler = 0;
  let tampon = 0;
  let j = 0;
  for (let i = 0; i < metin.length; i++) {
    const kod = metin.charCodeAt(i);
    const deger = kod < 128 ? (TERS[kod] ?? -1) : -1;
    if (deger < 0) throw new TypeError('base64url karakteri geçersiz');
    tampon = (tampon << 6) | deger;
    bitler += 6;
    if (bitler >= 8) {
      bitler -= 8;
      cikti[j++] = (tampon >> bitler) & 0xff;
    }
    tampon &= (1 << bitler) - 1;
  }
  if (tampon !== 0) throw new TypeError('base64url son bitleri kanonik değil');
  return cikti;
}

/** Uzunluğu da denetleyen çözücü (anahtar, nonce, imza alanları için). */
export function b64dUzunluk(metin: string, baytSayisi: number): Baytlar {
  const baytlar = b64d(metin);
  if (baytlar.length !== baytSayisi) throw new TypeError(`beklenen ${baytSayisi} bayt`);
  return baytlar;
}

const kodlayici = new TextEncoder();
const cozucu = new TextDecoder('utf-8', { fatal: true });

export function utf8(metin: string): Baytlar {
  return kopya(kodlayici.encode(metin));
}

export function utf8Coz(baytlar: Uint8Array): string {
  return cozucu.decode(baytlar);
}

/** Herhangi bir Uint8Array görünümünü yeni ArrayBuffer'a kopyalar. */
export function kopya(baytlar: Uint8Array): Baytlar {
  const yeni = new Uint8Array(baytlar.length);
  yeni.set(baytlar);
  return yeni;
}

export function baytBirlestir(...parcalar: readonly Uint8Array[]): Baytlar {
  let toplam = 0;
  for (const p of parcalar) toplam += p.length;
  const cikti = new Uint8Array(toplam);
  let konum = 0;
  for (const p of parcalar) {
    cikti.set(p, konum);
    konum += p.length;
  }
  return cikti;
}

export function rastgeleBaytlar(sayi: number): Baytlar {
  const baytlar = new Uint8Array(sayi);
  globalThis.crypto.getRandomValues(baytlar);
  return baytlar;
}

/** Sabit zamanlı bayt eşitliği (uzunluk farkı hemen false). */
export function baytEsitMi(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let fark = 0;
  for (let i = 0; i < a.length; i++) fark |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return fark === 0;
}

// Seçili tek e-posta gövdesini düz metin ayrıştırıcısının blok biçimine çevirir (saf).
// Yalnız UTF-8 quoted-printable, base64 ve text/html; MIME ayrıştırma, ağ ve bağımlılık yok.

export interface GovdeBicimi {
  /** Seçili gövdenin içerik türü (ör. `text/html; charset=utf-8`); yoksa düz metin. */
  icerikTuru?: string;
  /** Content-Transfer-Encoding (`quoted-printable` ya da `base64`); yoksa kodlamasız. */
  aktarimKodlamasi?: string;
}

const VARLIKLAR: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const VARLIK = /&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|([a-zA-Z]+));/gu;
const ETIKET = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([\s\S]*)>$/u;
// Nitelikler sırayla okunur: `data-href` ya da başka niteliğin değeri içindeki `href=` sayılmaz.
const NITELIK = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gu;
// Görünen metindeki adres bağlantı hedefi sayılmaz; hedef yalnız href'tir.
const GORUNEN_URL = /https?:\/\/\S*/giu;
// Blok sınırı (düz metindeki boş satır) ve satır sonu üreten etiketler; script/style içeriği atılır.
const BLOK_ETIKETI = new Set(['p', 'tr', 'li', 'hr', 'table', 'ul', 'ol', 'article', 'section']);
const SATIR_ETIKETI = new Set([
  'br', 'div', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'dd', 'blockquote', 'header', 'footer', 'center',
]);
const ATLANAN_ETIKET = new Set(['script', 'style']);
// Dolgu yalnız sonda, en çok iki `=`.
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;

/** Quoted-printable: yumuşak satır sonları silinir, `=XX` dizileri UTF-8 bayt olarak çözülür. */
export function qpCoz(metin: string): string {
  return metin
    .replace(/=[ \t]*(?:\r?\n|$)/gu, '')
    .replace(/(?:=[0-9A-Fa-f]{2})+/gu, s => Buffer.from(s.replace(/=/gu, ''), 'hex').toString('utf8'));
}

/**
 * Base64: MIME boşlukları atılır, alfabe ve son dolgu doğrulanır; bozuksa ya da geçersiz UTF-8 ise null.
 * `kesik` (boyut sınırında kesilmiş) girdide eksik son dörtlü doğrulamadan sonra atılır ve yarım kalan
 * son UTF-8 karakteri çözülmez.
 */
export function base64Coz(metin: string, kesik = false): string | null {
  let s = metin.replace(/[ \t\r\n]+/gu, '');
  if (!BASE64.test(s)) return null;
  if (kesik) s = s.slice(0, s.length - (s.length % 4));
  if (s.length % 4 !== 0) return null;
  const bayt = Buffer.from(s, 'base64');
  // Kanonik olmayan dolgu (sıfır olmayan dolgu bitleri) bozuk sayılır.
  if (bayt.toString('base64') !== s) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bayt, { stream: kesik });
  } catch {
    return null;
  }
}

/** Temel adlı varlıklar ve sayısal karakter başvuruları; bilinmeyen varlık olduğu gibi kalır. */
export function varlikCoz(metin: string): string {
  return metin.replace(VARLIK, (tam: string, ond?: string, onalti?: string, ad?: string) => {
    if (ad !== undefined) return VARLIKLAR[ad.toLowerCase()] ?? tam;
    const n = ond !== undefined ? Number.parseInt(ond, 10) : Number.parseInt(onalti ?? '', 16);
    if (!Number.isInteger(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return tam;
    return String.fromCodePoint(n);
  });
}

const metinParcasi = (s: string): string => varlikCoz(s.replace(/\s+/gu, ' '));
// Satır sonu yalnız gerekiyorsa eklenir; ardışık satır sonları sahte blok sınırı (boş satır) üretmez.
function satirSonu(s: string): string {
  let i = s.length - 1;
  while (i >= 0 && (s[i] === ' ' || s[i] === '\t')) i -= 1;
  return i < 0 || s[i] === '\n' ? s : `${s}\n`;
}

function hrefAl(nitelikler: string): string {
  for (const m of nitelikler.matchAll(NITELIK)) {
    if ((m[1] ?? '').toLowerCase() !== 'href') continue;
    const deger = varlikCoz(m[2] ?? m[3] ?? m[4] ?? '').replace(/\s+/gu, '');
    return /^https?:\/\//iu.test(deger) ? deger : '';
  }
  return '';
}

/** Etiketin kapanış `>` konumu; `=` sonrası tırnaklı değerin içindeki `>` atlanır. Kapanmamışsa -1. */
function etiketSonu(html: string, ac: number): number {
  for (let j = ac + 1; j < html.length; j++) {
    const c = html[j];
    if (c === '>') return j;
    if (c !== '=') continue;
    let k = j + 1;
    while (k < html.length && /\s/u.test(html[k] ?? '')) k += 1;
    const tirnak = html[k];
    if (tirnak !== '"' && tirnak !== "'") continue;
    const bitis = html.indexOf(tirnak, k + 1);
    if (bitis < 0) return -1;
    j = bitis;
  }
  return -1;
}

/**
 * HTML → blok metni. Bağlantının görünen metni satır(lar) olarak, gerçek href hedefi hemen ardından
 * ayrı satır olarak aynı bloğa yazılır. Tek geçişli tarayıcı: kesilmiş yarım etiket ve kapanmamış
 * script/style sonrası atılır.
 */
export function htmlMetneCevir(html: string): string {
  let cikti = '';
  let baglanti: { href: string; metin: string } | null = null;
  // Son blok sınırından beri bağlantı hedefi yazıldı mı (kardeş div'ler ayrı ilan bloğu olsun).
  let hedefVar = false;
  const yaz = (s: string): void => {
    if (baglanti === null) cikti += s;
    else baglanti.metin += s;
  };
  const satirBitir = (): void => {
    if (baglanti === null) cikti = satirSonu(cikti);
    else baglanti.metin = satirSonu(baglanti.metin);
  };
  const baglantiKapat = (hrefli: boolean): void => {
    if (baglanti === null) return;
    const satirlar = baglanti.metin.replace(GORUNEN_URL, ' ').split('\n').map(s => s.trim()).filter(s => s !== '');
    if (hrefli && baglanti.href !== '') {
      satirlar.push(baglanti.href);
      hedefVar = true;
    }
    baglanti = null;
    if (satirlar.length > 0) cikti = satirSonu(`${satirSonu(cikti)}${satirlar.join('\n')}`);
  };
  let i = 0;
  while (i < html.length) {
    const ac = html.indexOf('<', i);
    const metinSonu = ac < 0 ? html.length : ac;
    if (metinSonu > i) yaz(metinParcasi(html.slice(i, metinSonu)));
    if (ac < 0) break;
    if (html.startsWith('<!--', ac)) {
      const k = html.indexOf('-->', ac + 4);
      if (k < 0) break;
      i = k + 3;
      continue;
    }
    const kapa = etiketSonu(html, ac);
    if (kapa < 0) break;
    i = kapa + 1;
    const m = ETIKET.exec(html.slice(ac, i));
    if (m === null) continue;
    const kapanis = m[1] === '/';
    const ad = (m[2] ?? '').toLowerCase();
    if (ATLANAN_ETIKET.has(ad)) {
      if (kapanis) continue;
      const son = new RegExp(`</${ad}\\s*>`, 'giu');
      son.lastIndex = i;
      const s = son.exec(html);
      if (s === null) break;
      i = s.index + s[0].length;
      continue;
    }
    if (ad === 'a') {
      baglantiKapat(true);
      if (!kapanis) baglanti = { href: hrefAl(m[3] ?? ''), metin: '' };
      continue;
    }
    if (BLOK_ETIKETI.has(ad) || (ad === 'div' && kapanis && hedefVar && baglanti === null)) {
      satirBitir();
      yaz('\n');
      if (baglanti === null) hedefVar = false;
    } else if (SATIR_ETIKETI.has(ad)) satirBitir();
  }
  // Kapanmamış bağlantının hedefi güvenilmez: yalnız görünen metni kalır.
  baglantiKapat(false);
  return cikti;
}

/**
 * Aktarım kodlaması çözülür, HTML ise blok metnine çevrilir. Bozuk base64 boş metin verir; `kesik` base64
 * düz metinde yarım son satır atılır (ham akışta bunu bayt sınırı yapar).
 */
export function govdeCoz(ham: string, bicim: GovdeBicimi, kesik = false): { metin: string; html: boolean } {
  const kodlama = (bicim.aktarimKodlamasi ?? '').trim().toLowerCase();
  const html = (bicim.icerikTuru ?? '').split(';')[0]?.trim().toLowerCase() === 'text/html';
  let cozulmus: string;
  if (kodlama === 'base64') {
    cozulmus = base64Coz(ham, kesik) ?? '';
    // Yalnız CR ile ayrılmış satırlar da satır sonudur (ayrıştırıcı CR'yi LF sayar).
    if (kesik && !html) cozulmus = cozulmus.slice(0, Math.max(cozulmus.lastIndexOf('\n'), cozulmus.lastIndexOf('\r'), 0));
  } else cozulmus = kodlama === 'quoted-printable' ? qpCoz(ham) : ham;
  return { metin: html ? htmlMetneCevir(cozulmus) : cozulmus, html };
}

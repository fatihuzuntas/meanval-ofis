// Tarayıcı kalkanı sezgileri (saf): adres, başlık, sayfa metni ve eylem girdisinden kart kategorisi.
export type TarayiciKategori = 'odeme' | 'guvenlik' | 'silme';

export const KATEGORI_SIRASI: readonly TarayiciKategori[] = ['odeme', 'silme', 'guvenlik'];
const GOVDE_SINIRI = 64 * 1024;
const AYRAC = '[-_./ ]?';

/** Küçük harf, Türkçe harfler ASCII'ye katlanır, boşluk sadeleşir. */
export function katla(metin: string): string {
  return metin.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i').replace(/\s+/g, ' ');
}

function sozluk(terimler: readonly string[]): RegExp {
  const govde = terimler.map(t => t.replaceAll(' ', AYRAC)).join('|');
  return new RegExp('(?:^|[^a-z0-9])(?:' + govde + ')(?=$|[^a-z0-9])');
}

// Adres ve başlık sözlüğü (katlanmış, terim içi boşluk = isteğe bağlı ayraç). En iyi çaba: sezgisel, tam değil.
const ADRES_SOZLUGU: Readonly<Record<TarayiciKategori, RegExp>> = {
  odeme: sozluk([
    'checkout', 'payments?', 'pay', 'payouts?', 'billing', 'purchase', 'buy', 'order (?:confirm|confirmation|complete|review|place)',
    'place order', 'subscribe', 'upgrade', 'odeme', 'siparis(?: onay| ver| tamamla)?', 'satin al', 'havale', 'eft',
    'transfers?', 'para gonder', 'send money', 'withdraw(?:al)?', 'deposit', 'trade', 'payout', 'banka', 'bank',
    'internet sube', 'isube', 'kasse', 'bezahlen', 'zahlung', 'paiement', 'pago', 'pagar', 'comprar', 'servers? create',
  ]),
  guvenlik: sozluk([
    'passwords?', 'passwd', 'sifre', 'parola', 'reset', '2fa', '2sv', 'two factor', 'two step', 'mfa', 'security',
    'guvenlik', 'recovery', 'kurtarma', 'authenticator', 'passkeys?', 'app passwords', 'settings admin', 'passwort',
    'kennwort', 'sicherheit', 'seguridad', 'contrasena', 'securite', 'mot de passe',
  ]),
  silme: sozluk([
    'delete account', 'account delete', 'close account', 'account close', 'remove account', 'account remove',
    'account deletion', 'deactivate', 'hesap sil', 'hesap kapat', 'hesabi sil', 'hesabi kapat', 'hesabimi sil',
    'hesabimi kapat', 'konto loschen', 'eliminar cuenta', 'supprimer compte',
  ]),
};

// Ödeme sağlayıcı ve para hareketi hostları; host içinde geçen banka adları.
const ODEME_HOSTLARI = /(?:^|\.)(?:paypal\.[a-z.]+|checkout\.stripe\.com|buy\.stripe\.com|dashboard\.stripe\.com|iyzico\.com|iyzipay\.com|paytr\.com|pay\.google\.com|wise\.com|revolut\.com|papara\.com|binance\.[a-z.]+|btcturk\.com|paribu\.com|coinbase\.com|kraken\.com)$/;
const BANKA_HOSTU = /bank|banka|internetsube|isube|garantibbva|yapikredi|ziraat|qnb|enpara|kuveytturk|albaraka/;
// Arama ve yönlendirme anahtarlarının değeri sayfanın kendisini anlatmaz.
const YOK_SAYILAN_ANAHTAR = /^(?:q|query|search|s|k|keywords?|text|term|redirect\w*|return\w*|next|continue|callback\w*|ref|utm_\w+)$/i;
const YOL_DEGERI = /^[A-Za-z0-9_./-]{1,80}$/;

function adresParcala(ham: string): { host: string; yol: string } | undefined {
  const dene = (deger: string) => {
    try {
      return new URL(deger);
    } catch {
      return undefined;
    }
  };
  const adres = dene(ham.trim()) ?? dene('https://' + ham.trim());
  if (!adres) return undefined;
  let yol = adres.pathname;
  try {
    yol = decodeURIComponent(yol);
  } catch {
    // Bozuk yüzde kodlaması: ham yol kullanılır.
  }
  // Sorgu: anahtarlar ve yol benzeri değerler (route=checkout/confirm, tab=security); hash: SPA yolu.
  const sorgu = [...adres.searchParams].flatMap(([a, d]) =>
    YOK_SAYILAN_ANAHTAR.test(a) || !YOL_DEGERI.test(d) ? [a] : [a, d]).join('/');
  let hash = adres.hash.slice(1);
  try {
    hash = decodeURIComponent(hash);
  } catch {
    // Bozuk yüzde kodlaması: ham hash kullanılır.
  }
  const ekler = [sorgu, hash.slice(0, 300)].filter(Boolean).join('/');
  return { host: adres.hostname.toLowerCase(), yol: katla(yol + (ekler ? '/' + ekler : '')) };
}

function sirala(kume: ReadonlySet<TarayiciKategori>): TarayiciKategori[] {
  return KATEGORI_SIRASI.filter(k => kume.has(k));
}

export function adresKategorisi(url: string): TarayiciKategori[] {
  const parca = adresParcala(url);
  if (!parca) return [];
  const kume = new Set<TarayiciKategori>();
  if (ODEME_HOSTLARI.test(parca.host) || BANKA_HOSTU.test(parca.host)) kume.add('odeme');
  const metin = parca.host + '/' + parca.yol;
  for (const k of KATEGORI_SIRASI) if (ADRES_SOZLUGU[k].test(metin)) kume.add(k);
  return sirala(kume);
}

export function baslikKategorisi(baslik: string): TarayiciKategori[] {
  const metin = katla(baslik);
  return KATEGORI_SIRASI.filter(k => ADRES_SOZLUGU[k].test(metin));
}

// Son-eylem ifadeleri; "sepete ekle", "şifremi unuttum", tek başına "pay"/"onayla" bilinçli olarak yok.
const GOVDE_SOZLUGU: Readonly<Record<TarayiciKategori, RegExp>> = {
  odeme: sozluk([
    'pay now', 'buy now', 'place (?:your )?order', 'complete (?:your )?purchase', 'confirm (?:your )?payment', 'confirm and pay',
    'send money', 'siparisi (?:tamamla|onayla|ver)', 'siparis ver', 'odemeyi (?:tamamla|yap|onayla)', 'odeme yap',
    'simdi ode', 'satin al', 'simdi al', 'hemen al', "(?:havale(?:yi)?|eft(?:'?yi)?) gonder",
    'jetzt (?:kaufen|bezahlen)', 'zahlungspflichtig bestellen', '(?:pagar|comprar) ahora', 'confirmar pago',
    'payer maintenant', 'acheter maintenant',
  ]),
  guvenlik: sozluk([
    '(?:change|update|reset) (?:your )?password', '(?:parolayi|sifreyi|parolami|sifremi) (?:degistir|guncelle)',
    '(?:sifre|parola) degistir', 'iki adimli dogrulamayi kapat', 'turn off (?:2 step|two step|two factor) (?:verification|authentication)',
    '(?:disable|turn off) (?:2fa|two factor(?: authentication)?)', 'desactivar (?:2fa|la verificacion en dos pasos)',
    'kurtarma (?:e postas[a-z]*|telefon[a-z]*)(?: [a-z]+)? degistir', 'change (?:your )?recovery (?:email|phone)',
    'passwort andern',
  ]),
  silme: sozluk([
    'delete (?:my|your) account', '(?:close|deactivate) (?:my|your) account', 'hesabimi (?:kalici olarak )?(?:sil|kapat)',
    'hesabi sil', 'eliminar (?:mi |tu )?cuenta', 'konto loschen', 'supprimer (?:mon |le )?compte',
  ]),
};

export function govdeKategorisi(metin: string): TarayiciKategori[] {
  const katli = katla(metin.slice(0, GOVDE_SINIRI));
  return KATEGORI_SIRASI.filter(k => GOVDE_SOZLUGU[k].test(katli));
}

function luhnGecerli(rakamlar: string): boolean {
  let toplam = 0;
  for (let i = 0; i < rakamlar.length; i++) {
    let r = Number(rakamlar[rakamlar.length - 1 - i]);
    if (i % 2 === 1) {
      r *= 2;
      if (r > 9) r -= 9;
    }
    toplam += r;
  }
  return toplam % 10 === 0;
}

export function kartNumarasiVar(metin: string): boolean {
  for (const eslesme of metin.matchAll(/(?<!\d[ -]?)\d(?:[ -]?\d){12,18}(?![ -]?\d)/g)) {
    const rakamlar = eslesme[0].replace(/[ -]/g, '');
    if (rakamlar.length >= 13 && rakamlar.length <= 19 && luhnGecerli(rakamlar)) return true;
  }
  return false;
}

function ibanGecerli(aday: string): boolean {
  const duzen = aday.slice(4) + aday.slice(0, 4);
  let kalan = 0;
  for (const harf of duzen) {
    const deger = /\d/.test(harf) ? harf : String(harf.charCodeAt(0) - 55);
    for (const r of deger) kalan = (kalan * 10 + Number(r)) % 97;
  }
  return kalan === 1;
}

export function ibanVar(metin: string): boolean {
  // Gruplar arası tek boşluk; sona yapışmış kelime için son gruplar sırayla atılır.
  for (const eslesme of metin.toUpperCase().matchAll(/(?<![A-Z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,40}/g)) {
    const gruplar = eslesme[0].split(' ');
    for (let n = gruplar.length; n >= 1; n--) {
      const aday = gruplar.slice(0, n).join('');
      if (aday.length < 15) break;
      if (aday.length <= 34 && /^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(aday) && ibanGecerli(aday)) return true;
    }
  }
  return false;
}

/** Eylem girdisindeki dizgeler: kart numarası ya da IBAN ödeme; kesin son-eylem ifadesi ilgili kategori. */
export function girdiKategorisi(dizgeler: readonly string[]): TarayiciKategori[] {
  const kume = new Set<TarayiciKategori>();
  let kalan = GOVDE_SINIRI;
  for (const dizge of dizgeler) {
    if (kalan <= 0) break;
    const parca = dizge.slice(0, kalan);
    kalan -= parca.length;
    if (kartNumarasiVar(parca) || ibanVar(parca)) kume.add('odeme');
    for (const k of govdeKategorisi(parca)) kume.add(k);
  }
  return sirala(kume);
}

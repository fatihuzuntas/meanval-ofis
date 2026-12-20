export type RedactSecenek = {
  kayitliSirlar?: Iterable<string>;
  // Yalnız host'un git'ten aldığı, tipli commit alanı için.
  gitCommitSha?: boolean;
};

const sirlar = new Set<string>();
export const kayitliSirlar: ReadonlySet<string> = sirlar;

let kayitDeseni: RegExp | undefined;

function regexKacir(metin: string): string {
  return metin.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
}

function sirDeseni(degerler: Iterable<string>): RegExp | undefined {
  const varyantlar = new Set<string>();
  for (const deger of degerler) {
    if (deger.length < 8) continue;
    varyantlar.add(deger);
    varyantlar.add(JSON.stringify(deger).slice(1, -1));
    const urlKodlu = encodeURIComponent(deger.toWellFormed());
    varyantlar.add(urlKodlu);
    varyantlar.add(urlKodlu.replace(/%[\da-f]{2}/gi, parca => parca.toLowerCase()));
  }
  const alternatifler = [...varyantlar].sort((a, b) => b.length - a.length).map(regexKacir);
  return alternatifler.length === 0 ? undefined : new RegExp(alternatifler.join('|'), 'g');
}

export function sirKaydet(deger: string): void {
  if (deger.length < 8 || sirlar.has(deger)) return;
  sirlar.add(deger);
  kayitDeseni = undefined;
}

type Kural = {
  tur: string;
  desen: RegExp;
  /** Eşleşmeyi kabul eder; reddedilirse aynı konumdan bir sonrakine geçilir. */
  dogrula?: (eslesme: RegExpExecArray) => boolean;
  degerKonumu?: 'son' | 'url';
  onKosul?: string;
};

// Ucuz ön süzgeç: ad bu kökleri içermiyorsa hiç aday olmaz (1 MiB log bütçesi).
const GizliAnahtarParcasi = /pass|pwd|secret|token|key|auth|credential|cookie|bearer|session/i;
const AnahtarKarakteri = String.raw`[\w.-]`;
const GizliAnahtar = `(?=${AnahtarKarakteri}*(?:${GizliAnahtarParcasi.source}))[a-z_]${AnahtarKarakteri}*`;

// Ad kelimelere bölünür (camelCase, snake, kebab, nokta); karar tam kelimeyle verilir.
// Böylece `passed`, `keyboard`, `monkey`, `author` ve sözleşme alanı `key` maskelenmez.
const SayacKelimesi = new Set([
  'count', 'counts', 'limit', 'limits', 'max', 'min', 'total', 'usage', 'used', 'budget', 'policy',
  'hint', 'hints', 'length', 'len', 'layout', 'type', 'ttl', 'expires', 'expiry', 'format', 'pattern',
]);
const TamSirKelimesi = new Set([
  'pass', 'pwd', 'secret', 'secrets', 'token', 'tokens', 'auth', 'oauth', 'bearer', 'cookie', 'cookies',
  'credential', 'credentials', 'authorization', 'authentication',
]);
const AnahtarNiteleyici = new Set([
  'api', 'private', 'secret', 'access', 'auth', 'encryption', 'signing', 'ssh', 'master', 'license',
  'deploy', 'client', 'service', 'aws', 'gpg', 'pgp', 'bearer', 'crypto',
]);
// Birleşik yazılmış adlar (PGPASSWORD, clientsecret, accesstoken): yalnız belirsizliği olmayan kökler.
const BirlesikKok = /password|passwd|passphrase|credential|apikey|privatekey|secretkey|accesskey|cookie|authorization/;

function kelimeleriAyir(ad: string): string[] {
  const parcalar = ad.split(/[^A-Za-z\d]+/).filter(parca => parca.length > 0);
  const kelimeler = new Set<string>();
  for (const parca of parcalar) {
    kelimeler.add(parca.toLowerCase()); // karışık büyük/küçük yazım (PwD) bütün parça olarak da denenir
    const camel = parca.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
    for (const kelime of camel.toLowerCase().split(' ')) kelimeler.add(kelime);
  }
  return [...kelimeler];
}

/** Alan adı sır taşır mı? `metin`: ortam/log satırı biçimi (yalnız büyük harfli çıplak `KEY` sayılır). */
function gizliAnahtarMi(ad: string, metin = false): boolean {
  const kelimeler = kelimeleriAyir(ad);
  if (kelimeler.length === 1 && kelimeler[0] === 'key') return metin && ad === 'KEY';
  if (kelimeler.some(kelime => SayacKelimesi.has(kelime))) return false;
  if (metin && kelimeler.includes('session')) return true; // WEB_SESSION_ID=... satırı
  if (kelimeler.some(kelime => TamSirKelimesi.has(kelime) || BirlesikKok.test(kelime)
    || kelime.endsWith('secret') || kelime.endsWith('token') || kelime.endsWith('pwd'))) return true;
  return kelimeler.includes('key') && kelimeler.some(kelime => AnahtarNiteleyici.has(kelime));
}

// Sayısal token sayacı (tokenGirdi, input_tokens): yalnız sayı ya da null değerinde ve sayaç niteleyicisiyle açık kalır.
// null: SUM(null) gibi boş sayaç; sır taşımaz (canlı tur 3 YB1).
// `Token: 1729`, `botToken: 123` gibi niteleyicisiz ya da sır niteleyicili alanlar gizli kalır.
const TokenSayacNiteleyici = new Set([
  'girdi', 'girdisi', 'girdileri', 'cikti', 'ciktisi', 'ciktilari', 'sayi', 'sayisi', 'sayac', 'toplam', 'toplami',
  'adet', 'adedi', 'yazilan', 'okunan', 'kullanilan', 'harcanan', 'once', 'sonra',
  'input', 'output', 'prompt', 'completion', 'cache', 'cached', 'reasoning', 'context', 'thinking', 'creation', 'read',
]);
const TokenSirNiteleyici = new Set(['refresh', 'bot', 'id', 'csrf', 'session', 'jwt', 'host', 'push', 'device', 'otp']);

function tokenSayaciMi(ad: string, deger: unknown): boolean {
  if (deger !== null && (typeof deger !== 'number' || !Number.isFinite(deger))) return false;
  const kelimeler = kelimeleriAyir(ad);
  if (!kelimeler.some(k => k === 'token' || k === 'tokens')) return false;
  const digerleri = kelimeler.filter(k => !k.endsWith('token') && !k.endsWith('tokens'));
  if (digerleri.some(k => TamSirKelimesi.has(k) || BirlesikKok.test(k) || AnahtarNiteleyici.has(k)
    || TokenSirNiteleyici.has(k))) return false;
  return digerleri.some(k => TokenSayacNiteleyici.has(k));
}

// Tipli protokol kimlikleri: 32+ hex olabilir; genel `hex` kuralından muaf (kayıtlı sırlar yine gizlenir).
const ProtokolKimligi = /^(?:session|run|thread)[_-]?id$/i;
const ProtokolKimligiEnUzun = 63; // 64 hex host.token ile ayırt edilemez: maskelenir.
// Tipli git SHA alanı (git.ts): yalnız tam 40 hex SHA-1 sır sayılmaz; 64 hex host.token gibi maskelenir.
const GitShaAlani = /^(?:sha|(?:yerel|uzak|commit|head)Sha)$/;
const GitSha1 = /^[a-f\d]{40}$/;

const CiftTirnakIci = String.raw`(?:\\[\s\S]|[^"\\])*`;

function jsonAlanDeseni(anahtar: string): RegExp {
  return new RegExp(String.raw`"${anahtar}"\s*:\s*"(${CiftTirnakIci})`, 'gi');
}

const standartKurallar: readonly Kural[] = [
  {
    tur: 'pem', onKosul: '-----BEGIN ',
    desen: /-----BEGIN ([A-Z0-9][A-Z0-9 -]{0,64})-----[ \t]*(?:\r?\n|(?:\\r)?\\n)(?:(?!-----BEGIN )[\s\S])*?-----END \1-----/g,
  },
  {
    // Çıktı sınırında `-----END` kopmuş özel anahtar: başlıktan metnin sonuna kadar gizlenir.
    tur: 'pem', onKosul: 'PRIVATE KEY-----',
    desen: /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----[ \t]*(?:\r?\n|(?:\\r)?\\n)(?=[A-Za-z0-9+/=])(?![\s\S]*-----END \1-----)[\s\S]*/g,
  },
  {
    tur: 'authorization', onKosul: ':', degerKonumu: 'son',
    desen: /(?<![\w-])(?:Proxy-)?Authorization[ \t]*:[ \t]*(\S[^\r\n]*)/gi,
  },
  {
    tur: 'authorization', onKosul: '"', degerKonumu: 'son',
    desen: jsonAlanDeseni('(?:Proxy-)?Authorization'),
  },
  {
    tur: 'url', onKosul: '://', degerKonumu: 'url',
    desen: /(?<![a-z\d+.-])[a-z][a-z\d+.-]*:\/\/([^\s/?#<>"']+)@/gi,
  },
  {
    tur: 'ortam', onKosul: '"', degerKonumu: 'son',
    desen: jsonAlanDeseni(GizliAnahtar),
    dogrula: e => gizliAnahtarMi(/^"([^"]*)"/.exec(e[0])?.[1] ?? ''),
  },
  {
    tur: 'ortam', degerKonumu: 'son',
    dogrula: e => gizliAnahtarMi(/^(?:--)?([\w.-]+)/.exec(e[0])?.[1] ?? '', true),
    desen: new RegExp(
      String.raw`(?<![\w.-])(?:--)?${GizliAnahtar}[ \t]*[=:][ \t]*("${CiftTirnakIci}"?|'[^']*'?|[^\s"'][^\r\n]*)`,
      'gi',
    ),
  },
  { tur: 'anthropic', onKosul: 'sk-ant-', desen: /(?<![\w-])sk-ant-[A-Za-z0-9_-]{12,}(?![\w-])/g },
  { tur: 'openai', onKosul: 'sk-', desen: /(?<![\w-])sk-(?!ant-)[A-Za-z0-9_-]{16,}(?![\w-])/g },
  { tur: 'github', onKosul: '_', desen: /(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})(?![\w-])/g },
  { tur: 'stripe', onKosul: 'sk_', desen: /(?<![\w-])sk_(?:live|test)_[A-Za-z0-9]{12,}(?![\w-])/g },
  { tur: 'npm', onKosul: 'npm_', desen: /(?<![\w-])npm_[A-Za-z0-9]{16,}(?![\w-])/g },
  { tur: 'gitlab', onKosul: 'glpat-', desen: /(?<![\w-])glpat-[A-Za-z0-9_-]{12,}(?![\w-])/g },
  { tur: 'aws', onKosul: 'AKIA', desen: /(?<!\w)AKIA[A-Z0-9]{16}(?!\w)/g },
  { tur: 'google', onKosul: 'AIza', desen: /(?<![\w-])AIza[A-Za-z0-9_-]{35}(?![\w-])/g },
  { tur: 'google.oauth', onKosul: 'ya29.', desen: /(?<![\w-])ya29\.[A-Za-z0-9_-]{12,}(?![\w-])/g },
  { tur: 'google.oauth', onKosul: 'GOCSPX-', desen: /(?<![\w-])GOCSPX-[A-Za-z0-9_-]{12,}(?![\w-])/g },
  { tur: 'slack', onKosul: 'xox', desen: /(?<![\w-])xox[abprs]-[A-Za-z0-9-]{10,}(?![\w-])/g },
  {
    tur: 'jwt', onKosul: 'eyJ',
    desen: /(?<![\w-])eyJ[A-Za-z0-9_-]+\.(?:[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)(?![\w-])/g,
  },
  {
    tur: 'bearer', degerKonumu: 'son',
    desen: /(?<![\w-])Bearer[ \t]+((?:\d+\|[A-Za-z0-9._~+/-]+|[A-Za-z0-9._~+/-]{8,})=*)/gi,
  },
  { tur: 'sanctum', onKosul: '|', desen: /(?<![\w-])\d+\|[A-Za-z0-9]{20,}(?![\w-])/g },
  { tur: 'basic', degerKonumu: 'son', desen: /(?<![\w-])Basic[ \t]+([A-Za-z0-9+/]{4,}={0,2})(?![\w+/=])/gi },
  {
    tur: 'curl', onKosul: '-u', degerKonumu: 'son',
    desen: /(?<![\w-])(?:-u|--user)(?:[ \t]+|=)("(?:\\.|[^"\\:\r\n])*:(?:\\.|[^"\\\r\n])*"|'[^':\r\n]*:[^'\r\n]*'|[^\s"':]*:[^\s"']*)/g,
  },
  {
    tur: 'telegram', onKosul: ':',
    desen: /(?<=\/bot)\d+:[A-Za-z0-9_-]+|(?<![\w-])\d{6,}:[A-Za-z0-9_-]{30,}(?![\w-])/g,
  },
  { tur: 'hex', desen: /\b[0-9a-f]{32,}\b/gi },
];

type Imlec = { kural: Kural; bas: number; son: number };

function ilerlet(imlec: Imlec, metin: string): boolean {
  const { desen, degerKonumu, dogrula } = imlec.kural;
  let eslesme = desen.exec(metin);
  while (eslesme !== null && dogrula !== undefined && !dogrula(eslesme)) {
    desen.lastIndex = eslesme.index + 1;
    eslesme = desen.exec(metin);
  }
  if (eslesme === null) return false;
  imlec.son = desen.lastIndex - (degerKonumu === 'url' ? 1 : 0);
  const deger = degerKonumu && eslesme[1];
  imlec.bas = deger === undefined ? eslesme.index : imlec.son - deger.length;
  return true;
}

function gizli(tur: string, uzunluk?: number): string {
  return `[GİZLİ:${tur === 'hex' && uzunluk === 64 ? 'host.token' : tur}]`;
}

function tekKuraliUygula(metin: string, imlec: Imlec): string {
  const { tur } = imlec.kural;
  const maske = gizli(tur);
  let sonuc = '';
  let son = 0;
  do {
    const isaret = tur === 'hex' && imlec.son - imlec.bas === 64 ? gizli('host.token') : maske;
    sonuc += metin.slice(son, imlec.bas) + isaret;
    son = imlec.son;
  } while (ilerlet(imlec, metin));
  return sonuc + metin.slice(son);
}

function metniGizle(metin: string, kurallar: readonly Kural[]): string {
  const imlecler: Imlec[] = [];
  for (const kural of kurallar) {
    if (kural.onKosul !== undefined && !metin.includes(kural.onKosul)) continue;
    const imlec = { kural, bas: 0, son: 0 };
    if (ilerlet(imlec, metin)) imlecler.push(imlec);
  }

  const ilk = imlecler[0];
  if (ilk === undefined) return metin;
  if (imlecler.length === 1) return tekKuraliUygula(metin, ilk);

  // Aralıkları konum sırasıyla birleştir, örtüşen sırların tamamını gizle.
  let son = 0;
  let maske = '';
  let sonuc = '';

  let secilen = ilk;
  while (true) {
    let sira = 0;
    for (let indis = 1; indis < imlecler.length; indis++) {
      const imlec = imlecler[indis];
      if (imlec && (imlec.bas < secilen.bas || (imlec.bas === secilen.bas && imlec.son > secilen.son))) {
        sira = indis;
        secilen = imlec;
      }
    }
    if (secilen.bas >= son) {
      sonuc += maske + metin.slice(son, secilen.bas);
      maske = gizli(secilen.kural.tur, secilen.son - secilen.bas);
    }
    son = Math.max(son, secilen.son);
    if (!ilerlet(secilen, metin)) imlecler.splice(sira, 1);
    const siradaki = imlecler[0];
    if (siradaki === undefined) break;
    secilen = siradaki;
  }
  return sonuc + maske + metin.slice(son);
}

function kayitKurallariniHazirla(ekSirlar?: Iterable<string>): Kural[] {
  const kurallar: Kural[] = [];
  if (sirlar.size > 0) kayitDeseni ??= sirDeseni(sirlar);
  if (kayitDeseni) kurallar.push({ tur: 'kayitli', desen: kayitDeseni });
  const ekDesen = ekSirlar && sirDeseni(ekSirlar);
  if (ekDesen) kurallar.push({ tur: 'kayitli', desen: ekDesen });
  return kurallar;
}

export function redact(metin: string, secenek?: RedactSecenek): string {
  const kayitKurallari = kayitKurallariniHazirla(secenek?.kayitliSirlar);
  if (secenek?.gitCommitSha && /^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(metin)) {
    return metniGizle(metin, kayitKurallari);
  }
  return metniGizle(metin, [...kayitKurallari, ...standartKurallar]);
}

export function redactDerin(veri: unknown, secenek?: Pick<RedactSecenek, 'kayitliSirlar'>): unknown {
  const kurallar = [...kayitKurallariniHazirla(secenek?.kayitliSirlar), ...standartKurallar];
  const gorulenler = new WeakMap<object, object>();
  const hexsizKurallar = kurallar.filter(kural => kural.tur !== 'hex');

  function donustur(deger: unknown): unknown {
    if (typeof deger === 'string') return metniGizle(deger, kurallar);
    if (deger === null || typeof deger !== 'object') return deger;
    const gorulen = gorulenler.get(deger);
    if (gorulen) return gorulen;

    if (Array.isArray(deger)) {
      const sonuc: unknown[] = [];
      gorulenler.set(deger, sonuc);
      for (const oge of deger) sonuc.push(donustur(oge));
      return sonuc;
    }

    const sonuc: Record<string, unknown> = {};
    gorulenler.set(deger, sonuc);
    for (const [anahtar, alan] of Object.entries(deger)) {
      const kimlik = typeof alan === 'string' && (
        (alan.length <= ProtokolKimligiEnUzun && ProtokolKimligi.test(anahtar))
        || (GitShaAlani.test(anahtar) && GitSha1.test(alan)));
      Object.defineProperty(sonuc, metniGizle(anahtar, kurallar), {
        value: gizliAnahtarMi(anahtar) && !tokenSayaciMi(anahtar, alan)
          ? gizli('alan')
          : kimlik ? metniGizle(alan, hexsizKurallar) : donustur(alan),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return sonuc;
  }

  return donustur(veri);
}

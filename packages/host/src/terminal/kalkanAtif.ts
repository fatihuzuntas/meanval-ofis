// Terminal atıf yasağı: commit, etiket, PR, issue, sürüm ve gist metninde AI atfı (ortak kurallar git/atif.ts).
// `git commit -F dosya` gibi dosyadan okunan mesaj görünmez (bilinen sınır); global commit-msg kancası ikinci hattır.
import { atifTara } from '../git/atif.js';
import { komutParcalari, komutSozcukleri } from '../kalkan/kabuk.js';

const GIT_DEGERLI_SECENEK = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env']);
const GIT_ALT_KOMUTLARI = new Set(['commit', 'tag', 'notes', 'merge', 'commit-tree', 'am', 'rebase', 'revert', 'cherry-pick']);
const GH_ALT_KOMUTLARI: ReadonlyMap<string, readonly string[]> = new Map([
  ['pr', ['create', 'edit', 'comment', 'merge', 'review']],
  ['issue', ['create', 'comment', 'edit']],
  ['release', ['create', 'edit']],
  ['gist', ['create', 'edit']],
]);
/**
 * Değer içinde satır başına bağlı olmayan trailer: `-m "x Co-Authored-By: Claude"`, `--trailer "Assisted-by=Gemini"`.
 * Başta sözcük sınırı yok: çift tırnaktaki `\n` ayrıştırıcıda `n` kalır (`xnnAssisted-by`).
 */
const CAPASIZ_TRAILER =
  /(?:co-authored-by|authored-by|assisted-by|generated-by|signed-off-by)\s*[:=][^\n]*\b(?:claude|anthropic|codex|openai|chatgpt|gemini|antigravity|copilot|cursor)\b/i;
const ESKI_ATIF = /co-authored-by:\s*claude|noreply@anthropic\.com|generated with \[?claude code/i;
/** Bitişik değer önekleri (`-mMesaj`, `--body=…`); gh alan değeri `body=…` de çözülür. */
const DEGER_ONEKI = /^(?:--(?:message|body|notes|title|subject|trailer|field|raw-field)=|-[mb])/;
const ALAN_ONEKI = /^[A-Za-z_][\w.[\]]*=/;
const ALAN_SECENEGI = /^(?:-f|-F|--field|--raw-field)$/;
/** git tag yalnız açıklamalı/imzalı etiket oluştururken metin yayımlar (`--list` değil). */
const TAG_METINLI = /^(?:-[^-]*[asumF]|--(?:annotate|sign|local-user|message|file)(?:=|$))/;
const YAZAN_YONTEM = /^(?:POST|PATCH|PUT)$/i;

/** Gerçek alt komut: `git -C x commit` → commit. */
export function gitAltKomutu(argumanlar: readonly string[]): string | undefined {
  for (let i = 0; i < argumanlar.length; i++) {
    const arguman = argumanlar[i]!;
    if (GIT_DEGERLI_SECENEK.has(arguman)) i++;
    else if (!arguman.startsWith('-')) return arguman;
  }
  return undefined;
}

/** gh api: açık yöntem POST/PATCH/PUT ya da yöntemsiz alan/girdi; GET ve search/ uç noktası okumadır. */
function ghApiYazar(argumanlar: readonly string[]): boolean {
  let yontem: string | undefined;
  let alan = false;
  for (let i = 0; i < argumanlar.length; i++) {
    const a = argumanlar[i] ?? '';
    if (a === '-X' || a === '--method') yontem = argumanlar[++i];
    else if (a.startsWith('--method=')) yontem = a.slice('--method='.length);
    else if (/^-X./.test(a)) yontem = a.slice(2);
    else if (ALAN_SECENEGI.test(a) || /^--(?:field|raw-field|input)(?:=|$)/.test(a) || /^-[fF]./.test(a)) alan = true;
  }
  if (yontem !== undefined) return YAZAN_YONTEM.test(yontem);
  return alan && !argumanlar.some(a => /^\/?search\//.test(a));
}

/** Komut metin yayımlayan bir git/gh alt komutu mu. */
function metinYayimlar(sozler: readonly string[]): boolean {
  const [ad, ...argumanlar] = sozler;
  if (ad === 'git') {
    const alt = gitAltKomutu(argumanlar) ?? '';
    if (alt === 'tag') return argumanlar.some(a => TAG_METINLI.test(a));
    return GIT_ALT_KOMUTLARI.has(alt);
  }
  if (ad !== 'gh') return false;
  const [grup = '', eylem = '', ...kalan] = argumanlar;
  if (grup === 'api') return ghApiYazar([eylem, ...kalan]);
  return GH_ALT_KOMUTLARI.get(grup)?.includes(eylem) ?? false;
}

/** Mesaj stdin'den (heredoc, here-string, boru) okunuyor mu: o zaman komutun tamamı taranır. */
function stdindenOkur(parca: readonly string[]): boolean {
  return parca.some(a => a === '-' || a === '/dev/stdin' || a === '-F-' || /=@?-$/.test(a) || a.startsWith('<<'));
}

/** `$'…'` (ANSI-C) kaçışları: `\xHH`, `\uHHHH`, `\UHHHHHHHH`, sekizli `\NNN`, `\t`; geçersiz kod noktası boşluk olur. */
function kacisCoz(metin: string): string {
  const kod = (n: number) => (n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
  return metin
    .replace(/\\x([0-9a-fA-F]{1,2})/g, (_m, h: string) => kod(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{1,4})/g, (_m, h: string) => kod(parseInt(h, 16)))
    .replace(/\\U([0-9a-fA-F]{1,8})/g, (_m, h: string) => kod(parseInt(h, 16)))
    .replace(/\\([0-7]{1,3})/g, (_m, o: string) => kod(parseInt(o, 8)))
    .replaceAll('\\t', '\t');
}

/** Tek değer satır satır taranır; literal `\n` gerçek satır sonu sayılır, kabuk kaçışları çözülmüş hâli de taranır. */
function degerdeAtif(deger: string): boolean {
  const ham = deger.replaceAll('\\n', '\n');
  return [ham, kacisCoz(ham)].some(metin => atifTara(metin).length > 0 || CAPASIZ_TRAILER.test(metin) || ESKI_ATIF.test(metin));
}

/**
 * git commit/tag/merge… ya da gh pr/issue/release/gist/api metninde yasak AI atfı. Yalnız yayımlayan komutun
 * argüman değerleri tek tek taranır (bir değerdeki trailer başka değerdeki adla birleşmez); mesaj stdin'den
 * geliyorsa komutun tamamı taranır.
 */
export function atifIceriyor(komut: string): boolean {
  const yayimlayanlar = komutParcalari(komut).filter(parca => metinYayimlar(komutSozcukleri(parca)));
  if (yayimlayanlar.length === 0) return false;
  if (yayimlayanlar.some(stdindenOkur) && degerdeAtif(komut)) return true;
  return yayimlayanlar.some(parca => parca.some((arguman, i) => {
    const deger = arguman.replace(DEGER_ONEKI, '');
    const alan = ALAN_SECENEGI.test(parca[i - 1] ?? '') || /^-[fF]./.test(arguman) || /^--(?:field|raw-field)=/.test(arguman);
    return degerdeAtif(alan ? deger.replace(/^-[fF]/, '').replace(ALAN_ONEKI, '') : deger);
  }));
}

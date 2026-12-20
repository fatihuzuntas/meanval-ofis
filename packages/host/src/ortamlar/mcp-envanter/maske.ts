// Sır minimizasyonu (S9 §5): argv, URL ve hata metinleri.
const SIR_ANAHTAR = /(token|secret|key|ref|password|passwd|credential|auth|bearer|cookie)/i;
const SIR_DEGER = /^(?:[A-Za-z0-9_\-+/=.]{28,}|(?:sk|pk|ghp|gho|xox[a-z]|eyJ)[A-Za-z0-9_\-.]{10,})$/;
const UZUN_DIZGE = /[A-Za-z0-9_\-+/=.]{28,}/g;
export const HATA_UZUNLUGU = 200;

// `şema://` ya da `jdbc:postgresql://` gibi zincirli şema öneki.
const URL_ONEKI = /^((?:[a-z][a-z0-9+.-]*:)+)\/\//i;
// Yolda sır sayılan parça (Zapier/Slack biçimli jeton).
const YOL_SIRRI = /^[A-Za-z0-9_\-+=.~%]{20,}$/;
// `Authorization: Bearer …` gibi başlık argümanı.
const BASLIK = /^([\w-]+)\s*:\s*\S/;

/**
 * URL'de userinfo, sorgu, parça ve uzun yol parçaları maskelenir; URL değilse null.
 * Ayrıştırılamayan ya da belirsiz ayrışan URL kapalı kalır: önekten sonrası `<gizli>`.
 */
function urlMaskele(s: string): string | null {
  const onek = URL_ONEKI.exec(s)?.[1];
  if (onek === undefined) return null;
  const kapali = `${onek}//<gizli>`;
  let x: URL;
  try {
    x = new URL(s);
  } catch {
    return kapali;
  }
  // Opak şema (jdbc:) ya da yolda '@' kalan (parolada kodlanmamış '/' ya da '@') belirsizdir.
  const opak = x.protocol !== onek.toLowerCase() || (x.host === '' && x.protocol !== 'file:');
  if (opak || x.pathname.includes('@')) return kapali;
  const kimlik = x.username !== '' || x.password !== '';
  const yol = x.pathname.split('/').map((p) => (YOL_SIRRI.test(p) ? '<gizli>' : p)).join('/');
  if (!kimlik && x.search === '' && x.hash === '' && yol === x.pathname) return s;
  return `${x.protocol}//${kimlik ? '<gizli>@' : ''}${x.host}${yol}${x.search === '' ? '' : '?<gizli>'}${x.hash === '' ? '' : '#<gizli>'}`;
}

export function argvMaskele(args: readonly string[], home: string): string[] {
  const cikti: string[] = [];
  let onceki: string | null = null;
  for (const a of args) {
    let s = String(a);
    const url = urlMaskele(s);
    if (onceki !== null && SIR_ANAHTAR.test(onceki)) s = '<gizli>';
    else if (/^--?[\w-]+=/.test(s) || /^\w+=/.test(s)) {
      const [k = '', ...v] = s.split('=');
      const deger = v.join('=');
      if (SIR_ANAHTAR.test(k) || SIR_DEGER.test(deger)) s = `${k}=<gizli>`;
      else {
        const degerUrl = urlMaskele(deger);
        if (degerUrl !== null) s = `${k}=${degerUrl}`;
      }
    } else if (url !== null) s = url;
    else if (SIR_ANAHTAR.test(BASLIK.exec(s)?.[1] ?? '')) s = `${BASLIK.exec(s)?.[1] ?? ''}: <gizli>`;
    else if (SIR_DEGER.test(s) && !s.includes('/') && !s.startsWith('@')) s = '<gizli>';
    cikti.push(home === '' ? s : s.replaceAll(home, '~'));
    onceki = /^--?[\w-]+$/.test(String(a)) ? String(a) : null;
  }
  return cikti;
}

/** Uzak sunucuda yalnız origin; ayrıştırılamazsa sabit etiket. */
export function urlOrigin(u: string): string {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}`;
  } catch {
    return '<geçersiz-url>';
  }
}

/** Sunucudan gelen hata metni sır içerebilir: URL sorgusu ve uzun dizgiler maskelenir, 200 karaktere kesilir. */
export function hataKisalt(mesaj: string, home = ''): string {
  let s = mesaj.replace(/\?[^\s"')]*/g, '?<gizli>').replace(UZUN_DIZGE, '<gizli>');
  if (home !== '') s = s.replaceAll(home, '~');
  return s.length > HATA_UZUNLUGU ? `${s.slice(0, HATA_UZUNLUGU)}…` : s;
}

/** `${VAR}` ya da `$VAR` genişletilmeden kaldı mı? */
export function degiskenKaldiMi(...degerler: readonly string[]): boolean {
  return degerler.some((d) => /\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(d));
}

const YAZMA_ADI = /(^|_)(deploy|delete|remove|execute|exec|write|create|update|restart|stop|apply|run_sql|push|merge|control)(_|$)/i;
/** Tool adına göre "yazma yetenekli" etiketi (çağırmaz). */
export function yazmaYetenekliMi(toolAdlari: readonly string[]): boolean {
  return toolAdlari.some((t) => YAZMA_ADI.test(t));
}

// Alan adı normalizasyonu ve kayıtlı alan (eTLD+1) çıkarımı (saf). Tam Public Suffix List yok;
// küçük sonek listesi var. Listede olmayan iki seviyeli sonekte sorgu `bulunamadi` döner, veri bozulmaz.
import { isIP } from 'node:net';
import { AlanAdiSemasi } from '@ofis/contracts';

/** Kayıtlı alanı son üç etiket olan sonekler. */
export const IKI_SEVIYELI_SONEKLER: ReadonlySet<string> = new Set([
  'com.tr', 'net.tr', 'org.tr', 'gen.tr', 'web.tr', 'info.tr', 'biz.tr', 'tv.tr', 'bel.tr', 'k12.tr', 'edu.tr',
  'gov.tr', 'av.tr', 'dr.tr', 'name.tr', 'tel.tr', 'pol.tr', 'tsk.tr', 'bbs.tr',
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'co.za', 'com.br', 'com.cy',
]);

/** Barındırma platformlarının paylaşılan sonekleri: altındaki adlar müşteri alan adı değildir. */
export const PLATFORM_SONEKLERI: ReadonlySet<string> = new Set([
  'sslip.io', 'nip.io', 'traefik.me', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'github.io',
  'web.app', 'firebaseapp.com', 'onrender.com', 'fly.dev', 'herokuapp.com', 'railway.app', 'up.railway.app',
  'azurewebsites.net', 'cloudfront.net', 'ngrok.io', 'ngrok-free.app', 'trycloudflare.com', 'coolify.io',
]);

const YEREL_TLDLER: ReadonlySet<string> = new Set(['localhost', 'local', 'test', 'example', 'invalid', 'internal', 'lan', 'home']);

/** Girdiyi (URL, büyük harf, sonda nokta, IDN) küçük harf punycode FQDN'e indirir; geçersizse null. */
export function alanAdiNormalize(girdi: string): string | null {
  const ham = girdi.trim();
  if (ham === '' || /\s/.test(ham)) return null;
  let ad: string;
  try {
    const url = new URL(ham.includes('://') ? ham : `https://${ham}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username !== '' || url.password !== '') return null;
    ad = url.hostname.toLowerCase();
  } catch {
    return null;
  }
  while (ad.endsWith('.')) ad = ad.slice(0, -1);
  if (ad.startsWith('[') || isIP(ad) !== 0) return null;
  return AlanAdiSemasi.safeParse(ad).success ? ad : null;
}

export function tld(ad: string): string {
  return ad.slice(ad.lastIndexOf('.') + 1);
}

/** Yerel, test ya da platform adı mı (aday olmaz). */
export function adayDisiMi(fqdn: string): boolean {
  if (YEREL_TLDLER.has(tld(fqdn))) return true;
  for (const sonek of PLATFORM_SONEKLERI) {
    if (fqdn === sonek || fqdn.endsWith(`.${sonek}`)) return true;
  }
  return false;
}

/** FQDN'in kayıtlı alanı (eTLD+1); aday dışı ya da yetersiz etiketse null. */
export function kayitliAlan(fqdn: string): string | null {
  if (AlanAdiSemasi.safeParse(fqdn).success === false || adayDisiMi(fqdn)) return null;
  const etiketler = fqdn.split('.');
  const sonIki = etiketler.slice(-2).join('.');
  const adet = IKI_SEVIYELI_SONEKLER.has(sonIki) ? 3 : 2;
  if (etiketler.length < adet) return null;
  return etiketler.slice(-adet).join('.');
}

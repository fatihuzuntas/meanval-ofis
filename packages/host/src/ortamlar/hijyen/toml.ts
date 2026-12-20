import { nesneMi } from './mcp.js';

type Nesne = Record<string, unknown>;
const ANAHTAR = String.raw`(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)+"|'[^']+')`;
const BASLIK = new RegExp(`^\\[mcp_servers\\.(${ANAHTAR})(?:\\.(env|http_headers|headers))?\\]$`);
const ATAMA = new RegExp(`^(${ANAHTAR})\\s*=\\s*(.+)$`);
const MUTFERIT = /"(?:[^"\\]|\\.)*"|'[^']*'/g;

function satirYorumunuAt(metin: string): string {
  return metin.replace(/"(?:[^"\\]|\\.)*"|'[^']*'|#.*$/g, x => x.startsWith('#') ? '' : x).trim();
}

function dizge(ham: string): string | null {
  if (/^'[^']*'$/.test(ham)) return ham.slice(1, -1);
  if (/^[A-Za-z0-9_-]+$/.test(ham)) return ham;
  if (!ham.startsWith('"')) return null;
  try {
    const deger: unknown = JSON.parse(ham);
    return typeof deger === 'string' ? deger : null;
  } catch {
    return null;
  }
}

function degerCoz(ham: string): unknown {
  if (ham.startsWith('[') && ham.endsWith(']')) {
    const icerik = ham.slice(1, -1);
    if (!/^[\s,]*$/.test(icerik.replace(MUTFERIT, ''))) return undefined;
    return [...icerik.matchAll(MUTFERIT)].map(e => dizge(e[0]));
  }
  if (ham.startsWith('{') && ham.endsWith('}')) {
    const tablo: Nesne = Object.create(null) as Nesne;
    for (const parca of ham.slice(1, -1).match(/(?:[^,'"]|"(?:[^"\\]|\\.)*"|'[^']*')+/g) ?? []) {
      const [, a, d] = ATAMA.exec(parca.trim()) ?? [];
      const ad = a === undefined ? null : dizge(a);
      const deger = d === undefined ? null : dizge(d.trim());
      if (ad !== null && deger !== null) tablo[ad] = deger;
    }
    return tablo;
  }
  return dizge(ham) ?? undefined;
}

const ALANLAR = new Set(['command', 'args', 'url', 'type', 'env', 'http_headers', 'headers',
  'bearer_token_env_var', 'bearer_token', 'access_token']);

export function codexMcpAyristir(metin: string): { tablo: Nesne; hataSatiri: number | null } {
  const tablo: Nesne = Object.create(null) as Nesne;
  let hedef: Nesne | null = null;
  let hataSatiri: number | null = null;
  const satirlar = metin.split('\n');
  for (let i = 0; i < satirlar.length; i++) {
    const satir = satirYorumunuAt(satirlar[i] ?? '');
    if (!satir) continue;
    if (satir.startsWith('[')) {
      hedef = null;
      const [, ad, alt] = BASLIK.exec(satir) ?? [];
      if (ad === undefined) {
        if (/^\[mcp_servers\./.test(satir)) hataSatiri ??= i + 1;
        continue;
      }
      const isim = dizge(ad);
      if (isim === null) {
        hataSatiri ??= i + 1;
        continue;
      }
      const sunucu: Nesne = nesneMi(tablo[isim]) ? tablo[isim] : {};
      tablo[isim] = sunucu;
      if (alt === undefined) hedef = sunucu;
      else {
        const altTablo: Nesne = nesneMi(sunucu[alt]) ? sunucu[alt] : Object.create(null) as Nesne;
        sunucu[alt] = hedef = altTablo;
      }
      continue;
    }
    if (!hedef) continue;
    const [, a, d] = ATAMA.exec(satir) ?? [];
    const ad = a === undefined ? null : dizge(a);
    if (ad === null || d === undefined) {
      hataSatiri ??= i + 1;
      continue;
    }
    const baslangic = i + 1;
    let ham = d;
    if (d.startsWith('[') && !d.endsWith(']')) {
      while (i + 1 < satirlar.length) {
        const devam = satirYorumunuAt(satirlar[i + 1] ?? '');
        if (devam.startsWith('[')) break;
        i++;
        ham += ` ${devam}`;
        if (devam.endsWith(']')) break;
      }
    }
    const deger = degerCoz(ham);
    if (deger !== undefined) Object.defineProperty(hedef, ad, { value: deger, writable: true, configurable: true, enumerable: true });
    else if (ALANLAR.has(ad)) hataSatiri ??= baslangic;
  }
  return { tablo, hataSatiri };
}

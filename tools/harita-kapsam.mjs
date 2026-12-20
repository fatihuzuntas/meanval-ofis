#!/usr/bin/env node
// Kod haritası kapsamı: bütün paketlerin (host, desktop, cep, contracts, role, mobil-protokol, sahne-model,
// yerlesim, sahte-cli, ofis-mac) kaynak dosyalarından `docs/harita/*.md` içinde geçmeyenleri dizin başına
// listeler. Kaynak: .ts/.tsx/.mjs/.swift (test ve .d.ts hariç). Ağsız; yalnız dosya sistemini okur.
//   node tools/harita-kapsam.mjs          → okunur liste + son üç satırda özet
//   node tools/harita-kapsam.mjs --json   → { kapsamlar: { host: { toplam, eksik[] }, ... }, eksikToplam }
// Bir dosya "geçer" sayılır: (a) köke göre göreli yolu (`orkestrasyon/depo.ts`; çıplak, `H/` ya da tam yol
// önekiyle) haritada geçiyorsa, ya da (b) yalın adı bütün alanlarda tekse ve yalın adı (`yokla.ts`, önünde `/`
// olmadan) geçiyorsa. Kökteki dosyanın yalın adı tek değilse önekli yol gerekir. Host göçleri sayılmaz.
// `packages/host/test/harita/tazelik.test.ts` her alanın eksik sayısını bu betikten okur (eşik 0).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..');
const HARITA = join(KOK, 'docs/harita');

const KAPSAMLAR = [
  { ad: 'host', kok: 'packages/host/src', kisa: 'H/', haric: ['migrations/'] },
  { ad: 'desktop', kok: 'apps/desktop/src', kisa: 'D/', haric: [] },
  { ad: 'cep', kok: 'apps/cep/src', kisa: null, haric: [] },
  { ad: 'contracts', kok: 'packages/contracts/src', kisa: 'C/', haric: [] },
  { ad: 'role', kok: 'packages/role/src', kisa: 'R/', haric: [] },
  { ad: 'mobil-protokol', kok: 'packages/mobil-protokol/src', kisa: null, haric: [] },
  { ad: 'sahne-model', kok: 'packages/sahne-model/src', kisa: null, haric: [] },
  { ad: 'yerlesim', kok: 'packages/yerlesim/src', kisa: null, haric: [] },
  { ad: 'sahte-cli', kok: 'tools/sahte-cli/src', kisa: null, haric: [] },
  { ad: 'ofis-mac', kok: 'tools/ofis-mac', kisa: null, haric: [] },
];

// Derleme çıktısı ve bağımlılık dizinleri gezilmez.
const ATLA = new Set(['.build', 'dist', 'node_modules']);

/** Dizini özyinelemeli gezer; `kok`a göre göreli yolları döndürür. */
function dosyalar(kok, alt = '') {
  const sonuc = [];
  for (const g of readdirSync(join(KOK, kok, alt), { withFileTypes: true })) {
    const yol = alt === '' ? g.name : `${alt}/${g.name}`;
    if (g.isDirectory()) {
      if (!ATLA.has(g.name)) sonuc.push(...dosyalar(kok, yol));
    } else if (g.isFile()) sonuc.push(yol);
  }
  return sonuc;
}

const kacis = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Göreli yol (ya da tekse yalın ad) haritada sınırlı biçimde geçiyor mu. */
function geciyor(metin, kapsam, goreli, adTek) {
  const onekler = [`${kacis(kapsam.kok)}/`];
  if (kapsam.kisa !== null) onekler.push(`(?<![A-Za-z0-9_])${kacis(kapsam.kisa)}`);
  const serbest = '(?:^|[^A-Za-z0-9_.\\-/])';
  const ad = goreli.split('/').pop() ?? goreli;
  const adaylar = [`(?:${onekler.join('|')})${kacis(goreli)}`];
  // Alt dizindeki dosyanın göreli yolu öneksiz de yeter; kökteki dosyada bu yalın addır.
  if (goreli.includes('/') || adTek) adaylar.push(`${serbest}${kacis(goreli)}`);
  if (adTek) adaylar.push(`${serbest}${kacis(ad)}`);
  return new RegExp(`(?:${adaylar.join('|')})(?![A-Za-z0-9_])`, 'm').test(metin);
}

export function kapsamOlc() {
  const metin = readdirSync(HARITA)
    .filter((d) => d.endsWith('.md'))
    .sort()
    .map((d) => readFileSync(join(HARITA, d), 'utf8'))
    .join('\n');
  const kapsamlar = {};
  let eksikToplam = 0;
  let dosyaToplam = 0;
  const kaynaklar = KAPSAMLAR.map((k) => dosyalar(k.kok)
    .filter((y) => /\.(tsx?|mjs|swift)$/.test(y) && !/\.(test|d)\.tsx?$/.test(y))
    .filter((y) => !k.haric.some((h) => y.startsWith(h)))
    .sort());
  // Yalın ad sayımı bütün alanlar birlikte: masaüstündeki `depo.ts` host'taki bir `depo.ts`yi örtmesin.
  const adSayisi = new Map();
  for (const y of kaynaklar.flat()) {
    const ad = y.split('/').pop() ?? y;
    adSayisi.set(ad, (adSayisi.get(ad) ?? 0) + 1);
  }
  for (const [i, k] of KAPSAMLAR.entries()) {
    const kaynak = kaynaklar[i] ?? [];
    const eksik = kaynak.filter((y) => !geciyor(metin, k, y, adSayisi.get(y.split('/').pop() ?? y) === 1));
    kapsamlar[k.ad] = { kok: k.kok, toplam: kaynak.length, eksik };
    eksikToplam += eksik.length;
    dosyaToplam += kaynak.length;
  }
  return { kapsamlar, eksikToplam, dosyaToplam };
}

const sonuc = kapsamOlc();
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(sonuc));
} else {
  for (const [ad, k] of Object.entries(sonuc.kapsamlar)) {
    console.log(`## ${ad} (${k.kok})`);
    const dizinler = new Map();
    for (const y of k.eksik) {
      const d = y.includes('/') ? y.slice(0, y.lastIndexOf('/')) : '.';
      dizinler.set(d, [...(dizinler.get(d) ?? []), y.split('/').pop()]);
    }
    for (const [d, adlar] of dizinler) console.log(`  ${d}/ (${adlar.length}): ${adlar.join(', ')}`);
  }
  // Alan başına eksik/toplam; son satır genel toplam.
  console.log(Object.entries(sonuc.kapsamlar).map(([ad, k]) => `${ad}: ${k.eksik.length}/${k.toplam}`).join(' · '));
  console.log(`toplam: ${sonuc.eksikToplam}/${sonuc.dosyaToplam} dosya haritada geçmiyor`);
}

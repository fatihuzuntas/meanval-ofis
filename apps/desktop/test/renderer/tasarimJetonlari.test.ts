// Tasarım jetonları: iki temada WCAG kontrastı, dosya hijyeni.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));
const JETON = readFileSync(`${KOK}src/renderer/tasarim/jetonlar.css`, 'utf8');
const BILESEN = readFileSync(`${KOK}src/renderer/tasarim/bilesenler.css`, 'utf8');
const HTML = readFileSync(`${KOK}src/renderer/index.html`, 'utf8');

type Cift = readonly [string, string];
const jetonlar = new Map<string, Cift>();
for (const m of JETON.matchAll(/--t-([a-z0-9-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/g)) {
  jetonlar.set(m[1] as string, [m[2] as string, m[3] as string]);
}

function parlaklik(hex: string): number {
  const k = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (k[0] as number) + 0.7152 * (k[1] as number) + 0.0722 * (k[2] as number);
}
function kontrast(a: string, b: string): number {
  const [x, y] = [parlaklik(a), parlaklik(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
const al = (ad: string, tema: 0 | 1): string => {
  const c = jetonlar.get(ad);
  if (!c) throw new Error(`jeton yok: ${ad}`);
  return c[tema];
};

const GRUPLAR = ['iyi', 'hata', 'uyari', 'surec', 'durgun', 'bilinmiyor', 'sg-claude', 'sg-agy', 'sg-codex'];

describe('jetonlar.css', () => {
  it('her grubun 4 jetonu var', () => {
    for (const g of GRUPLAR) for (const n of ['zemin', 'metin', 'cizgi', 'dolu']) expect(jetonlar.has(`${g}-${n}`)).toBe(true);
  });
  it('color-scheme ayarlamaz, nötr vurgu varsayılanı var', () => {
    expect(JETON).not.toMatch(/color-scheme/);
    expect(JETON).toMatch(/--t-vurgu:\s*var\(--t-durgun-dolu\)/);
  });
  for (const tema of [0, 1] as const) {
    const ad = tema === 0 ? 'açık' : 'koyu';
    it(`${ad} tema kontrastları`, () => {
      for (const g of GRUPLAR) {
        expect(kontrast(al(`${g}-metin`, tema), al(`${g}-zemin`, tema)), `${g} metin/zemin`).toBeGreaterThanOrEqual(4.5);
        expect(kontrast(al(`${g}-cizgi`, tema), al('yuzey', tema)), `${g} cizgi`).toBeGreaterThanOrEqual(3);
        expect(kontrast(al(`${g}-dolu`, tema), al('yuzey', tema)), `${g} dolu`).toBeGreaterThanOrEqual(3);
      }
      expect(kontrast(al('metin', tema), al('yuzey', tema))).toBeGreaterThanOrEqual(7);
      expect(kontrast(al('soluk', tema), al('yuzey', tema))).toBeGreaterThanOrEqual(4.5);
      expect(kontrast(al('soluk', tema), al('yuzey-2', tema))).toBeGreaterThanOrEqual(4.5);
      expect(kontrast(al('cizgi-guclu', tema), al('yuzey', tema))).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('tasarım dosyaları', () => {
  it('@import, url( ve http yok', () => {
    for (const s of [JETON, BILESEN]) {
      expect(s).not.toMatch(/@import/);
      expect(s).not.toMatch(/url\(/);
      expect(s).not.toMatch(/http/);
    }
  });
  it('bilesenler.css seçicilerinin hepsi .t- ile başlar', () => {
    const govde = BILESEN.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    const seciciler: string[] = [];
    for (const m of govde.matchAll(/([^{}]+)\{/g)) {
      const s = (m[1] as string).trim();
      if (s.startsWith('@')) continue;
      for (const p of s.split(',')) seciciler.push(p.trim());
    }
    expect(seciciler.length).toBeGreaterThan(20);
    for (const s of seciciler) expect(s, s).toMatch(/^\.t-/);
  });
  it('dosyalar ≤400 satır', () => {
    expect(JETON.split('\n').length).toBeLessThanOrEqual(400);
    expect(BILESEN.split('\n').length).toBeLessThanOrEqual(400);
  });
  it('index.html iki <link> içerir, sırası doğru', () => {
    const a = HTML.indexOf('./tasarim/jetonlar.css');
    const b = HTML.indexOf('./tasarim/bilesenler.css');
    expect(a).toBeGreaterThan(HTML.indexOf('./stil.css'));
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(HTML.indexOf('./sahne/sahne.css'));
  });
});

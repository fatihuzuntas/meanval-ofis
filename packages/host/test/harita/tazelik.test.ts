// Kod haritası tazelik kapısı: kod değişip `docs/harita/*.md` geride kalırsa kırmızı olur.
// Kapsam: bütün paketlerin kaynak dosyaları (tools/harita-kapsam.mjs), her alan için eşik 0.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MetodSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MIGRATIONLAR } from '../../src/migrations/index.js';

const KOK = fileURLToPath(new URL('../../../../', import.meta.url));
const HARITA = join(KOK, 'docs/harita');

// Haritada adı geçen ama diskte bulunmaması olağan yollar (çalışma anında oluşur, yöntem adı vb.).
const YOL_ISTISNALARI: ReadonlySet<string> = new Set<string>([
  'tools/list', // MCP JSON-RPC yöntem adı (host-dosyalar.md, mcp-envanter)
]);

// Harita dışında yolları aynı kuralla denetlenen belgeler (depo köküne göre).
const EK_BELGELER: readonly string[] = ['.claude/skills/harita/SKILL.md', 'CLAUDE.md', 'docs/YAPAY-ZEKA-REHBERI.md'];

// Kısaltmalı yol önekleri; haritadaki "Kısaltma:" satırlarıyla aynı olmalı.
const KISALTMALAR: Readonly<Record<string, string>> = {
  'C/': 'packages/contracts/src/',
  'H/': 'packages/host/src/',
  'D/': 'apps/desktop/src/',
  'R/': 'packages/role/src/',
};

const oku = (yol: string): string => readFileSync(join(KOK, yol), 'utf8');

/** Dizini özyinelemeli gezer; göreli (köke göre) dosya yollarını döndürür. */
function dosyalar(dizin: string): string[] {
  const sonuc: string[] = [];
  for (const g of readdirSync(join(KOK, dizin), { withFileTypes: true })) {
    const yol = `${dizin}/${g.name}`;
    if (g.isDirectory()) sonuc.push(...dosyalar(yol));
    else if (g.isFile()) sonuc.push(yol);
  }
  return sonuc;
}

/** Kaynaklardaki `CREATE TABLE [IF NOT EXISTS] <ad>` tablo adları. */
function tabloAdlari(yollar: readonly string[]): string[] {
  const adlar = new Set<string>();
  const desen = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const yol of yollar) {
    for (const m of oku(yol).matchAll(desen)) if (m[1] !== undefined) adlar.add(m[1]);
  }
  return [...adlar].sort();
}

/** Metinde ad, kelime sınırıyla geçiyor mu. */
const geciyor = (metin: string, ad: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_])${ad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_])`).test(metin);

const hataMesaji = (dosya: string, tur: string, eksik: readonly string[]): string =>
  `docs/harita/${dosya} güncellenmeli — ${tur}: ${eksik.join(', ')}`;

const tsDosyalari = (dizin: string): string[] => dosyalar(dizin).filter((y) => y.endsWith('.ts'));

/** Göreli yol eşlemesi için packages/apps/tools altındaki bütün dosyalar (üretilmiş dizinler hariç). */
function kaynakDosyalari(): string[] {
  const gez = (dizin: string): string[] => readdirSync(join(KOK, dizin), { withFileTypes: true })
    .filter((g) => !g.name.startsWith('.') && !['node_modules', 'dist', 'out', 'release'].includes(g.name))
    .flatMap((g) => (g.isDirectory() ? gez(`${dizin}/${g.name}`) : [`${dizin}/${g.name}`]));
  return ['packages', 'apps', 'tools'].flatMap(gez);
}

/** Belgedeki kırık yollar: tam yol, `H/` gibi kısaltmalı yol ve göreli kaynak yolu (`notlar/goc.ts`). */
function kirikYollar(etiket: string, metin: string, kaynaklar: readonly string[]): string[] {
  const kirik: string[] = [];
  const denetle = (yol: string, gorelide: boolean): void => {
    // Satır no, çapa, glob, <yer tutucu> ve `...` içerenler yol değil; derleme çıktısı (dist/out/release) diskte olmayabilir.
    if (/[:#*<>{}\s]|\.\.\./.test(yol) || /(^|\/)(dist|out|release)(\/|$)/.test(yol) || YOL_ISTISNALARI.has(yol)) return;
    const kisa = Object.keys(KISALTMALAR).find((k) => yol.startsWith(k));
    if (kisa !== undefined) {
      if (!existsSync(join(KOK, `${KISALTMALAR[kisa] ?? ''}${yol.slice(kisa.length)}`))) kirik.push(`${etiket}: ${yol}`);
    } else if (gorelide && /^[A-Z]\/\S/.test(yol)) {
      kirik.push(`${etiket}: ${yol} (bilinmeyen kısaltma; KISALTMALAR'a ekle)`);
    } else if (/^(packages|apps|tools|docs)\//.test(yol)) {
      if (!existsSync(join(KOK, yol))) kirik.push(`${etiket}: ${yol}`);
    } else if (gorelide && /^[A-Za-z][\w.-]*\/[\w./-]*\.(tsx?|mjs|js)$/.test(yol)) {
      // Göreli yol: bağlamı belgede (dizin başlığı, tablo); en az bir gerçek dosyanın sonu olmalı.
      if (!kaynaklar.some((k) => k.endsWith(`/${yol}`))) kirik.push(`${etiket}: ${yol} (göreli)`);
    }
  };
  const citler = [...metin.matchAll(/```[\s\S]*?```/g)].map((m) => m[0]).join('\n');
  // Çitli bloklar ters tırnak eşlemesini bozar; onları ayrıca ham tararız.
  const dis = metin.replace(/```[\s\S]*?```/g, '');
  for (const m of dis.matchAll(/`([^`\n]+)`/g)) denetle(m[1]?.trim() ?? '', true);
  // Ters tırnaksız yollar: düz metin ve mermaid blokları.
  const ham = `${dis.replace(/`[^`\n]+`/g, ' ')}\n${citler}`;
  for (const m of ham.matchAll(/(?<![A-Za-z0-9_./-])(?:packages|apps|tools|docs|[CHDR])\/[A-Za-z0-9_.\-/]*/g)) {
    denetle(m[0].replace(/[.,]+$/, ''), false);
  }
  return kirik;
}

/** `.gitattributes` içindeki export-ignore yolları (köke göre, başta/sonda `/` yok). */
function exportIgnoreYollari(): string[] {
  return oku('.gitattributes').split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#') && /\sexport-ignore(\s|$)/.test(l))
    .map((l) => (l.split(/\s+/)[0] ?? '').replace(/^\//, '').replace(/\/$/, ''))
    .filter((y) => y !== '');
}

/** Açık repoya giden .md dosyaları: export-ignore'lu yollar ve üretilmiş dizinler hariç. */
function acikBelgeler(ignore: readonly string[]): string[] {
  const atla = new Set(['node_modules', '.git', 'dist', 'out', 'release']);
  const gez = (dizin: string): string[] => readdirSync(join(KOK, dizin), { withFileTypes: true })
    .filter((g) => !atla.has(g.name))
    .flatMap((g) => {
      const yol = dizin === '' ? g.name : `${dizin}/${g.name}`;
      if (ignore.includes(yol)) return [];
      if (g.isDirectory()) return gez(yol);
      return g.isFile() && yol.endsWith('.md') ? [yol] : [];
    });
  return gez('');
}

const haritaDosyalari = (): string[] => readdirSync(HARITA).filter((d) => d.endsWith('.md')).sort();
const haritaOku = (dosya: string): string => readFileSync(join(HARITA, dosya), 'utf8');

/** Kimlik ters tırnak ya da tırnak içinde geçiyor mu (düz yazıdaki rastlantıyı saymaz). */
const tirnakli = (metin: string, ad: string): boolean => [`\`${ad}\``, `'${ad}'`, `"${ad}"`].some((b) => metin.includes(b));

/** `const <ad> ... new Set([...])` ya da `<ad> ... = [...]` içindeki tek tırnaklı dizgeler. */
function kumeDegerleri(yol: string, ad: string): string[] {
  const m = new RegExp(`${ad}\\b[^=]*=\\s*(?:new Set\\()?\\[([^\\]]*)\\]`).exec(oku(yol));
  return [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1] ?? '');
}

// Haritada geçmeyen kaynak dosyası eşiği (tools/harita-kapsam.mjs): yeni kaynak dosya haritaya eklenmeden kapı geçmez.
const KAPSAM_ESIK = 0;
const AlanSemasi = z.object({ kok: z.string(), eksik: z.array(z.string()) });
// Alan → eksik dosyanın satır olarak gireceği harita dosyası (alan adları betikteki KAPSAMLAR ile aynı).
const KAPSAM_HARITASI = [
  ['host', 'host-dosyalar.md'],
  ['desktop', 'masaustu-dosyalar.md'],
  ['cep', 'cep.md'],
  ['contracts', 'paketler.md'],
  ['role', 'paketler.md'],
  ['mobil-protokol', 'paketler.md'],
  ['sahne-model', 'paketler.md'],
  ['yerlesim', 'paketler.md'],
  ['sahte-cli', 'paketler.md'],
  ['ofis-mac', 'paketler.md'],
] as const;
type KapsamAlani = (typeof KAPSAM_HARITASI)[number][0];
const KapsamSemasi = z.object({
  kapsamlar: z.object(Object.fromEntries(KAPSAM_HARITASI.map(([a]) => [a, AlanSemasi])) as Record<KapsamAlani, typeof AlanSemasi>),
});
let kapsamOnbellek: z.infer<typeof KapsamSemasi> | undefined;
/** Kapsam betiğini bir kez koşar; sonucu alanlar arasında paylaşır. */
function kapsamOlc(): z.infer<typeof KapsamSemasi> {
  if (kapsamOnbellek !== undefined) return kapsamOnbellek;
  const cikti = execFileSync(process.execPath, [join(KOK, 'tools/harita-kapsam.mjs'), '--json'], { encoding: 'utf8' });
  kapsamOnbellek = KapsamSemasi.parse(JSON.parse(cikti) as unknown);
  return kapsamOnbellek;
}

describe('kod haritası tazeliği', () => {
  it('ofis.db tabloları veri-ofis-db.md §1 tablosunun ilk sütununda geçer', () => {
    const harita = readFileSync(join(HARITA, 'veri-ofis-db.md'), 'utf8');
    const bolum = harita.slice(harita.indexOf('\n## 1.'), harita.indexOf('\n## 2.'));
    // §1 satırının ilk hücresi: `| \`ad\`, \`ad2\` | göç | sahip |`.
    const satirlar = new Set(bolum.split('\n').filter((l) => l.startsWith('| `'))
      .flatMap((l) => [...(l.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '')));
    const tablolar = tabloAdlari(tsDosyalari('packages/host/src/migrations'));
    expect(tablolar.length).toBeGreaterThan(0);
    const eksik = tablolar.filter((t) => !satirlar.has(t));
    expect(eksik, hataMesaji('veri-ofis-db.md', '§1 tablosunda satırı olmayan tablolar', eksik)).toEqual([]);
  });

  it('kişisel kasa tabloları veri-kisisel.md içinde geçer', () => {
    const harita = readFileSync(join(HARITA, 'veri-kisisel.md'), 'utf8');
    const tablolar = tabloAdlari(tsDosyalari('packages/host/src/kisisel'));
    expect(tablolar.length).toBeGreaterThan(0);
    const eksik = tablolar.filter((t) => !geciyor(harita, t));
    expect(eksik, hataMesaji('veri-kisisel.md', 'eksik tablolar', eksik)).toEqual([]);
  });

  it('host src alt dizinleri host.md içinde geçer', () => {
    const harita = readFileSync(join(HARITA, 'host.md'), 'utf8');
    const dizinler = readdirSync(join(KOK, 'packages/host/src'), { withFileTypes: true })
      .filter((g) => g.isDirectory())
      .map((g) => g.name)
      .sort();
    const eksik = dizinler.filter((d) => !geciyor(harita, `packages/host/src/${d}`));
    expect(eksik, hataMesaji('host.md', 'eksik dizinler (packages/host/src/<ad>)', eksik)).toEqual([]);
  });

  it('masaüstü sekme bileşenleri masaustu.md içinde geçer', () => {
    const harita = readFileSync(join(HARITA, 'masaustu.md'), 'utf8');
    const adlar = dosyalar('apps/desktop/src/renderer/sekmeler')
      .filter((y) => y.endsWith('.tsx') && !/\.test\.tsx$/.test(y))
      .map((y) => (y.split('/').pop() ?? y).replace(/\.tsx$/, ''));
    const eksik = [...new Set(adlar)].filter((a) => !geciyor(harita, a)).sort();
    expect(eksik, hataMesaji('masaustu.md', 'eksik sekme bileşenleri', eksik)).toEqual([]);
  });

  it('haritalardaki ve ek belgelerdeki yollar (kısaltmalı, göreli, mermaid dahil) diskte var', () => {
    const kaynaklar = kaynakDosyalari();
    const belgeler = [...haritaDosyalari().map((d) => `docs/harita/${d}`), ...EK_BELGELER];
    const kirik = belgeler.flatMap((b) => kirikYollar(b, oku(b), kaynaklar));
    expect(kirik, `belge güncellenmeli — diskte olmayan yollar:\n${kirik.join('\n')}`).toEqual([]);
  });

  it('açık belgeler export-ignore\'lu (özel) yollara referans vermez', () => {
    const ignore = exportIgnoreYollari();
    expect(ignore.length, '.gitattributes export-ignore satırı bulunamadı').toBeGreaterThan(0);
    const kacis = (y: string): string => y.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const desen = new RegExp(`(?:(?<![A-Za-z0-9_./-])|(?<=\\.\\./))(?:${ignore.map(kacis).join('|')})(?![A-Za-z0-9_-])`, 'g');
    const belgeler = acikBelgeler(ignore);
    expect(belgeler.length).toBeGreaterThan(0);
    const kirik = belgeler.flatMap((b) => oku(b).split('\n').flatMap((satir, i) =>
      [...satir.matchAll(desen)].map((m) => `${b}:${i + 1}: ${m[0]}`)));
    expect(kirik, `açık belge özel (export-ignore) yola atıf yapıyor:\n${kirik.join('\n')}`).toEqual([]);
  });

  it('haritadaki "Kısaltma:" tanımları teste bilinen öneklerle aynı', () => {
    const tanimlar = haritaDosyalari().flatMap((d) =>
      [...haritaOku(d).matchAll(/`([A-Z]\/)` = `([^`]+)`/g)].map((m) => [d, m[1] ?? '', m[2] ?? ''] as const));
    expect(tanimlar.length).toBeGreaterThan(0);
    const uyumsuz = tanimlar.filter(([, k, y]) => KISALTMALAR[k] !== y).map(([d, k, y]) => `${d}: ${k} = ${y}`);
    expect(uyumsuz, 'tazelik.test.ts KISALTMALAR güncellenmeli').toEqual([]);
  });

  it('kök yolu depo köküdür', () => {
    expect(relative(KOK, HARITA)).toBe(join('docs', 'harita'));
  });
});

describe('kod haritası kapsamı', () => {
  it('masaüstü GRUPLAR sekme kimlikleri masaustu.md içinde geçer', () => {
    const kaynak = oku('apps/desktop/src/renderer/kabuk/sekmeler.ts');
    const gruplar = kaynak.slice(kaynak.indexOf('export const GRUPLAR'), kaynak.indexOf('export const TUM_SEKMELER'));
    const kimlikler = [...gruplar.matchAll(/sekmeler: \[([\s\S]*?)\]\s*\}/g)]
      .flatMap((m) => [...(m[1] ?? '').matchAll(/id: '([^']+)'/g)].map((x) => x[1] ?? ''));
    expect(kimlikler.length).toBeGreaterThanOrEqual(10);
    const eksik = kimlikler.filter((k) => !tirnakli(haritaOku('masaustu.md'), k));
    expect(eksik, hataMesaji('masaustu.md', 'eksik sekme kimlikleri', eksik)).toEqual([]);
  });

  it('Cep ekran kimlikleri cep.md içinde geçer', () => {
    const kimlikler = [...new Set([
      ...kumeDegerleri('apps/cep/src/Uygulama.tsx', 'EKRANLAR'),
      ...kumeDegerleri('apps/cep/src/bilesenler/Kabuk.tsx', 'DAHA_EKRANLARI'),
    ])];
    expect(kimlikler.length).toBeGreaterThanOrEqual(5);
    const eksik = kimlikler.filter((k) => !tirnakli(haritaOku('cep.md'), k));
    expect(eksik, hataMesaji('cep.md', 'eksik ekran kimlikleri', eksik)).toEqual([]);
  });

  it('RPC önekleri ve toplam yöntem sayısı rpc.md ile tutar', () => {
    const harita = haritaOku('rpc.md');
    const onekler = [...new Set(MetodSemasi.options.map((m) => m.split('.')[0] ?? m))];
    const eksik = onekler.filter((o) => !new RegExp(`(^|[^A-Za-z0-9_])${o}\\.`).test(harita));
    expect(eksik, hataMesaji('rpc.md', 'eksik önekler', eksik)).toEqual([]);
    const toplam = /Toplam (\d+) yöntem/.exec(harita);
    expect(toplam, 'rpc.md "Toplam N yöntem" cümlesi bulunamadı').not.toBeNull();
    expect(Number(toplam?.[1]), 'rpc.md "Toplam N yöntem" güncellenmeli').toBe(MetodSemasi.options.length);
  });

  it('her RPC yöntem adı rpc.md içinde tam geçer', () => {
    const harita = haritaOku('rpc.md');
    const eksik = MetodSemasi.options.filter((m) => !geciyor(harita, m));
    expect(eksik, hataMesaji('rpc.md', 'tam adı geçmeyen yöntemler (sıkıştırılmış yazım sayılmaz)', eksik)).toEqual([]);
  });

  it('röle tabloları paketler.md içinde geçer', () => {
    const tablolar = tabloAdlari(tsDosyalari('packages/role/src'));
    expect(tablolar.length).toBeGreaterThan(0);
    const eksik = tablolar.filter((t) => !geciyor(haritaOku('paketler.md'), t));
    expect(eksik, hataMesaji('paketler.md', 'eksik röle tabloları', eksik)).toEqual([]);
  });

  it('OFIS_* ortam değişkenleri paketler.md içinde geçer', () => {
    const adlar = new Set<string>();
    const kokler = ['packages', 'apps'].flatMap((u) =>
      readdirSync(join(KOK, u), { withFileTypes: true }).filter((g) => g.isDirectory()).map((g) => `${u}/${g.name}/src`));
    for (const k of kokler.filter((x) => existsSync(join(KOK, x)))) {
      for (const yol of dosyalar(k).filter((y) => /\.tsx?$/.test(y))) {
        for (const m of oku(yol).matchAll(/(?:env|ortam)(?:\.|\[['"])(OFIS_[A-Z_]+)/g)) adlar.add(m[1] ?? '');
      }
    }
    expect(adlar.size).toBeGreaterThan(0);
    const eksik = [...adlar].filter((a) => !geciyor(haritaOku('paketler.md'), a)).sort();
    expect(eksik, hataMesaji('paketler.md', 'eksik ortam değişkenleri', eksik)).toEqual([]);
  });

  it('göç sayısı veri-ofis-db.md içindeki en yüksek göç numarasına eşit', () => {
    const numaralar = [...haritaOku('veri-ofis-db.md').matchAll(/(?<![0-9])0(\d\d)(?![0-9])/g)].map((m) => Number(m[1]));
    expect(Math.max(...numaralar), hataMesaji('veri-ofis-db.md', 'son göç', [String(MIGRATIONLAR.length)]))
      .toBe(MIGRATIONLAR.length);
  });

  it.each(KAPSAM_HARITASI)('%s kaynak dosyaları haritada geçer (eksikler → %s)', (alan, dosya) => {
    expect(existsSync(join(HARITA, dosya)), `docs/harita/${dosya} yok`).toBe(true);
    const { kok, eksik } = kapsamOlc().kapsamlar[alan];
    const yollar = eksik.map((y) => `${kok}/${y}`);
    expect(eksik.length, `docs/harita/${dosya} güncellenmeli — haritada geçmeyen ${alan} dosyaları `
      + `(her birine 1 satır ekle; liste: node tools/harita-kapsam.mjs):\n${yollar.join('\n')}`)
      .toBeLessThanOrEqual(KAPSAM_ESIK);
  });
});

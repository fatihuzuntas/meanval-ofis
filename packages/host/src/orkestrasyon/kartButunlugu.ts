// Ofis kartı bütünlüğü: kalkansız taşıyıcı (codex, agy) koşusundan önce `calisanlar/*/CLAUDE.md` ve
// `kurumlar/*/BILGI.md` özetlenip `kosular/<runId>/kart-yedek/` altına yedeklenir; bitişte karşılaştırılır ve
// yalnız değişen/silinen kartın yedeği kalır (değişmeyen kopyalar birikmesin).
// Kart içeriği loglanmaz, değişiklik kimseye atfedilmez, geri yazma ya da silme yapılmaz.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ozelDizinHazirla } from '../yollar.js';

export const KART_SINIRI = 200;
export const KART_BOYUT_SINIRI_BAYT = 64 * 1024;
export const KART_YEDEK_DIZINI = 'kart-yedek';
/** Birleşik olay uyarısı sınırı (contracts `uyari` alanı). */
export const UYARI_SINIRI = 200;

const KART_TURLERI: ReadonlyArray<readonly [string, string]> = [['calisanlar', 'CLAUDE.md'], ['kurumlar', 'BILGI.md']];
const RUN_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
// Yol kaçışını ve log kirliliğini önler: yalnız düz klasör adı.
const AD_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RAPOR_SATIR_SINIRI = 50;
const YOK_KODLARI: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR', 'ELOOP']);

interface KartKaydi {
  ozet: string;
  /** Tam bayt yedeğinin yolu; yedek yazılamadıysa (ya da kart sınırı aştıysa) null. */
  yedek: string | null;
}

export interface KartGoruntusu {
  ofisKoku: string;
  yedekKoku: string;
  kartlar: Map<string, KartKaydi>;
  /** Listelenen tüm kart yolları (okunamayanlar dahil); eklenen kart tespiti buna göre. */
  bilinen: Set<string>;
  /** Kart sayısı sınırı aşıldı: eklenen kart izlenmez. */
  kesik: boolean;
}

export interface KartFarki {
  degisen: string[];
  silinen: string[];
  eklenen: string[];
}

/** Normal kart yolları (göreli, sıralı); dizin ve dosya sembolik bağları atlanır. */
async function kartYollari(kok: string, sinir: number): Promise<{ yollar: string[]; kesik: boolean }> {
  const yollar: string[] = [];
  for (const [ust, dosya] of KART_TURLERI) {
    const ustYol = join(kok, ust);
    if (!(await lstat(ustYol).catch(() => null))?.isDirectory()) continue;
    const adlar = (await readdir(ustYol, { withFileTypes: true }))
      .filter((g) => g.isDirectory() && AD_DESENI.test(g.name)).map((g) => g.name).sort();
    for (const ad of adlar) {
      if (!(await lstat(join(ustYol, ad, dosya)).catch(() => null))?.isFile()) continue;
      if (yollar.length >= sinir) return { yollar, kesik: true };
      yollar.push(`${ust}/${ad}/${dosya}`);
    }
  }
  return { yollar, kesik: false };
}

/** Kartı bağ izlemeden okur. Yoksa ya da normal dosya değilse null; sınırı aşan kart içeriksiz özetlenir. */
async function kartOku(kok: string, yol: string): Promise<{ ozet: string; icerik: Buffer | null } | null> {
  const [ust, ad] = yol.split('/');
  if (ust === undefined || ad === undefined) return null;
  for (const dizin of [join(kok, ust), join(kok, ust, ad)]) {
    if (!(await lstat(dizin).catch(() => null))?.isDirectory()) return null;
  }
  let h;
  try {
    h = await open(join(kok, yol), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (YOK_KODLARI.has((e as NodeJS.ErrnoException).code ?? '')) return null;
    throw e;
  }
  try {
    const bilgi = await h.stat();
    if (!bilgi.isFile()) return null;
    const tampon = Buffer.alloc(KART_BOYUT_SINIRI_BAYT + 1);
    let n = 0;
    while (n < tampon.length) {
      const { bytesRead } = await h.read(tampon, n, tampon.length - n, n);
      if (bytesRead === 0) break;
      n += bytesRead;
    }
    if (n > KART_BOYUT_SINIRI_BAYT) return { ozet: `asim:${bilgi.size}:${bilgi.mtimeMs}`, icerik: null };
    const icerik = tampon.subarray(0, n);
    return { ozet: createHash('sha256').update(icerik).digest('hex'), icerik };
  } finally {
    await h.close();
  }
}

/** Tam bayt yedeği: dizinler 0700, dosya 0600; yarım kalan yedek bırakılmaz. */
async function yedekYaz(yedekKoku: string, yol: string, icerik: Buffer): Promise<string> {
  const parcalar = yol.split('/');
  const dosya = parcalar.pop();
  if (dosya === undefined) throw new Error('Geçersiz kart yolu');
  let dizin = yedekKoku;
  for (const p of parcalar) {
    dizin = join(dizin, p);
    await ozelDizinHazirla(dizin);
  }
  const hedef = join(dizin, dosya);
  const h = await open(hedef, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await h.chmod(0o600);
    await h.writeFile(icerik);
    if ((await h.stat()).size !== icerik.length) throw new Error('Yedek eksik yazıldı');
  } catch (e) {
    await h.close();
    await rm(hedef, { force: true });
    throw e;
  }
  await h.close();
  return hedef;
}

/** Koşu öncesi görüntü; yedeklenemeyen kart yedeksiz izlenir. Dizin hazırlanamazsa fırlatır. */
export async function kartGoruntusuAl(ofisKoku: string, kosularDizini: string, runId: string): Promise<KartGoruntusu> {
  if (!RUN_ID_DESENI.test(runId)) throw new Error('Geçersiz runId (yol güvenliği)');
  const { yollar, kesik } = await kartYollari(ofisKoku, KART_SINIRI);
  const kosuDizini = join(kosularDizini, runId);
  const yedekKoku = join(kosuDizini, KART_YEDEK_DIZINI);
  const g: KartGoruntusu = { ofisKoku, yedekKoku, kartlar: new Map(), bilinen: new Set(yollar), kesik };
  if (yollar.length === 0) return g;
  for (const d of [kosularDizini, kosuDizini, yedekKoku]) await ozelDizinHazirla(d);
  for (const yol of yollar) {
    const okunan = await kartOku(ofisKoku, yol).catch(() => null);
    if (okunan === null) continue;
    const yedek = okunan.icerik === null ? null : await yedekYaz(yedekKoku, yol, okunan.icerik).catch(() => null);
    g.kartlar.set(yol, { ozet: okunan.ozet, yedek });
  }
  return g;
}

/** Değişmediği doğrulanan kartın yedeği silinir; boşalan klasörler ve yedek kökü de gider. Hata yutulur. */
async function yedekBuda(g: KartGoruntusu, degismeyen: readonly string[]): Promise<void> {
  for (const yol of degismeyen) {
    const kayit = g.kartlar.get(yol);
    if (kayit?.yedek == null) continue;
    await rm(kayit.yedek, { force: true }).catch(() => undefined);
    kayit.yedek = null;
    // Boş değilse rmdir başarısız olur: yalnız boşalan `ad` ve `ust` klasörleri silinir.
    const adDizini = dirname(yol);
    for (const d of [adDizini, dirname(adDizini)]) await rmdir(join(g.yedekKoku, d)).catch(() => undefined);
  }
  if ([...g.kartlar.values()].every((k) => k.yedek === null)) await rm(g.yedekKoku, { recursive: true, force: true }).catch(() => undefined);
}

/** Bitişte kartları yeniden özetler; karşılaştırılamayan kart sessizce atlanır (yedeği korunur). */
export async function kartFarkiBul(g: KartGoruntusu): Promise<KartFarki> {
  const fark: KartFarki = { degisen: [], silinen: [], eklenen: [] };
  const degismeyen: string[] = [];
  for (const [yol, kayit] of g.kartlar) {
    const simdi = await kartOku(g.ofisKoku, yol).catch(() => undefined);
    if (simdi === undefined) continue;
    if (simdi === null) fark.silinen.push(yol);
    else if (simdi.ozet !== kayit.ozet) fark.degisen.push(yol);
    else degismeyen.push(yol);
  }
  await yedekBuda(g, degismeyen);
  if (!g.kesik) {
    const son = await kartYollari(g.ofisKoku, KART_SINIRI * 2).catch(() => null);
    if (son !== null) fark.eklenen.push(...son.yollar.filter((y) => !g.bilinen.has(y)));
  }
  return fark;
}

export function farkSayisi(f: KartFarki): number {
  return f.degisen.length + f.silinen.length + f.eklenen.length;
}

/** Olay uyarısı: yalnız sayı ve ret önerisi (yol ve içerik yok). */
export function kartUyarisi(f: KartFarki): string | undefined {
  const n = farkSayisi(f);
  return n === 0 ? undefined : `${n} ofis kartı koşu sırasında değişti; raporu inceleyip reddedebilirsin`;
}

/** Rapor ayrıntısı: göreli yollar, varsa yedeğin yeri ve ret notu. */
export function kartRaporu(f: KartFarki, g: KartGoruntusu): string | undefined {
  if (farkSayisi(f) === 0) return undefined;
  const yedekNotu = (yol: string) => {
    const y = g.kartlar.get(yol)?.yedek ?? null;
    return y === null ? 'yedek yok' : `yedek: ${y}`;
  };
  const satirlar = [
    ...f.degisen.map((y) => `değişti: ${y} · ${yedekNotu(y)}`),
    ...f.silinen.map((y) => `silindi: ${y} · ${yedekNotu(y)}`),
    ...f.eklenen.map((y) => `eklendi: ${y}`),
  ];
  const gosterilen = satirlar.slice(0, RAPOR_SATIR_SINIRI).map((s) => `  - ${s}`);
  if (satirlar.length > RAPOR_SATIR_SINIRI) gosterilen.push(`  - … ${satirlar.length - RAPOR_SATIR_SINIRI} kart daha`);
  return [
    '  Ofis kartları koşu sırasında değişti. Otomatik geri yazma yapılmadı; kullanıcı değişikliği reddedebilir'
      + ' (yedekten elle geri yüklenir):',
    ...gosterilen,
  ].join('\n');
}

/** Uyarıları tek olay alanında birleştirir (en çok 200 karakter). */
export function uyariBirlestir(parcalar: ReadonlyArray<string | undefined>): string | undefined {
  const dolu = parcalar.filter((p): p is string => p !== undefined && p !== '');
  return dolu.length === 0 ? undefined : dolu.join(' · ').slice(0, UYARI_SINIRI);
}

// Çalıştırma profili algılayıcısı (plan §5.1). Yalnız dosya okur; hiçbir şey çalıştırmaz.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CalistirProfili, PaketYoneticisi } from '@ofis/contracts';
import { composePortlari, composeDosyasiSec } from './compose.js';

export interface AlgilamaSonucu {
  paketYoneticisi: PaketYoneticisi | null;
  profiller: CalistirProfili[];
  uyarilar: string[];
}

/** Bir seviye alt çalışma alanları (plan §5.1). */
const TEK_DIZINLER = ['web', 'api', 'client', 'backend', 'frontend', 'admin'];
const COKLU_DIZINLER = ['apps', 'packages'];
const AZAMI_PAKET_JSON = 1024 * 1024;

interface PaketJson {
  scripts: Record<string, string>;
  bagimliliklar: Set<string>;
}

async function dosyaVar(yol: string): Promise<boolean> {
  try {
    return (await stat(yol)).isFile();
  } catch {
    return false;
  }
}

async function dizinVar(yol: string): Promise<boolean> {
  try {
    return (await stat(yol)).isDirectory();
  } catch {
    return false;
  }
}

function kayit(deger: unknown): Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger) ? deger as Record<string, unknown> : {};
}

/** package.json'u güvenle okur; yoksa ya da bozuksa null. */
export async function paketJsonOku(dizin: string): Promise<PaketJson | null> {
  const yol = join(dizin, 'package.json');
  try {
    if ((await stat(yol)).size > AZAMI_PAKET_JSON) return null;
    const ham: unknown = JSON.parse(await readFile(yol, 'utf8'));
    const nesne = kayit(ham);
    const scripts: Record<string, string> = {};
    for (const [ad, deger] of Object.entries(kayit(nesne['scripts']))) if (typeof deger === 'string') scripts[ad] = deger;
    const bagimliliklar = new Set<string>([
      ...Object.keys(kayit(nesne['dependencies'])),
      ...Object.keys(kayit(nesne['devDependencies'])),
    ]);
    return { scripts, bagimliliklar };
  } catch {
    return null;
  }
}

/** Kilit dosyasından paket yöneticisi (plan §5.1); bun kurulu değil → npm + uyarı. */
export async function paketYoneticisiBul(dizinler: readonly string[]): Promise<{ pm: PaketYoneticisi | null; bun: boolean }> {
  for (const d of dizinler) {
    if (await dosyaVar(join(d, 'pnpm-lock.yaml'))) return { pm: 'pnpm', bun: false };
    if (await dosyaVar(join(d, 'package-lock.json'))) return { pm: 'npm', bun: false };
    if (await dosyaVar(join(d, 'yarn.lock'))) return { pm: 'yarn', bun: false };
    if (await dosyaVar(join(d, 'bun.lockb')) || await dosyaVar(join(d, 'bun.lock'))) return { pm: 'npm', bun: true };
  }
  return { pm: null, bun: false };
}

function calistirKomutu(pm: PaketYoneticisi, betik: string): string {
  return `${pm} run ${betik}`;
}

function onEk(goreliDizin: string): string {
  return goreliDizin === '' ? '' : `${goreliDizin.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()}-`;
}

type Taslak = Omit<CalistirProfili, 'id' | 'kaynak'> & { id: string };

/** Tek paket dizini için betik profilleri (plan §5.1 tablosu). */
export function betikProfilleri(paket: PaketJson, pm: PaketYoneticisi, kokMu: boolean, monorepo: boolean): Taslak[] {
  const s = paket.scripts;
  const d = paket.bagimliliklar;
  const sonuc: Taslak[] = [];
  const http = { http: '/', zamanAsimiSn: 90 };
  const betik = (id: string, ad: string, ad2: string, tercih: number | null, arg?: string, ek?: Partial<Taslak>): void => {
    sonuc.push({
      id, ad, komut: calistirKomutu(pm, ad2), tur: 'betik',
      ...(tercih !== null ? { port: { tercih, env: 'PORT', ...(arg !== undefined ? { arg } : {}) }, hazir: http } : { hazir: { zamanAsimiSn: 90 } }),
      ...ek,
    });
  };

  if (d.has('expo')) {
    betik('expo', 'Expo', 'start', 8081, '--port', { not: 'Expo geliştirme sunucusu; cihaz/simülatör ayrıca bağlanır' });
    return sonuc;
  }
  if (kokMu && monorepo && s['dev'] !== undefined) {
    betik('tumu', 'Tümü', 'dev', null, undefined, { not: 'Çok paketli geliştirme; portlar paketlerce belirlenir' });
  } else if (d.has('@nestjs/core') && (s['start:dev'] !== undefined || s['dev'] !== undefined)) {
    betik('nest', 'NestJS', s['start:dev'] !== undefined ? 'start:dev' : 'dev', 3000);
  } else if (s['dev'] !== undefined) {
    if (d.has('electron') || d.has('electron-vite')) betik('electron', 'Electron', 'dev', null, undefined, { not: 'Pencere açılır' });
    else if (d.has('astro')) betik('dev', 'Astro', 'dev', 4321, '--port');
    else if (d.has('next')) betik('dev', 'Next.js', 'dev', 3000, '-p');
    else if (d.has('vite')) betik('dev', 'Vite', 'dev', 5173, '--port');
    else betik('dev', 'Geliştirme', 'dev', 3000);
  }
  if (s['storybook'] !== undefined) betik('storybook', 'Storybook', 'storybook', 6006, '--port');
  if (s['build'] !== undefined && s['preview'] !== undefined && (d.has('astro') || d.has('vite'))) {
    const tercih = d.has('astro') ? 4321 : 4173;
    sonuc.push({
      id: 'onizleme', ad: 'Üretim önizleme', tur: 'betik',
      komut: `${calistirKomutu(pm, 'build')} && ${calistirKomutu(pm, 'preview')}`,
      port: { tercih, env: 'PORT', arg: '--port' }, hazir: { http: '/', zamanAsimiSn: 180 },
    });
  }
  if (s['start'] !== undefined && s['dev'] === undefined && s['start:dev'] === undefined) betik('start', 'Başlat', 'start', 3000);
  return sonuc;
}

async function dockerProfilleri(dizin: string): Promise<{ profiller: Taslak[]; uyarilar: string[] }> {
  const uyarilar: string[] = [];
  let dosyalar: string[];
  try {
    dosyalar = await readdir(dizin);
  } catch {
    return { profiller: [], uyarilar };
  }
  const compose = composeDosyasiSec(dosyalar);
  if (compose !== null) {
    const portlar = await composePortlari(join(dizin, compose));
    const ilk = portlar[0];
    if (portlar.length === 0) uyarilar.push(`${compose}: yayınlanan port bulunamadı`);
    return {
      profiller: [{
        id: 'docker', ad: 'Docker', tur: 'docker-compose', komut: `docker compose -f ${compose} up`,
        ...(ilk !== undefined ? { port: { tercih: ilk, sabit: true }, hazir: { http: '/', zamanAsimiSn: 180 } } : { hazir: { zamanAsimiSn: 180 } }),
        not: 'Compose portları dosyada sabittir; çakışma yalnız bildirilir',
      }],
      uyarilar,
    };
  }
  if (dosyalar.includes('Dockerfile')) {
    return {
      profiller: [{
        id: 'docker-imaj', ad: 'Docker imajı', tur: 'docker-imaj',
        komut: 'docker build -t ofis-yerel-{PROFIL} . && docker run --rm -p {PORT}:80 ofis-yerel-{PROFIL}',
        port: { tercih: 8080 }, hazir: { http: '/', zamanAsimiSn: 300 },
      }],
      uyarilar,
    };
  }
  return { profiller: [], uyarilar };
}

/** Taranacak göreli dizinler: kök + bir seviye çalışma alanları. */
async function calismaAlanlari(kok: string): Promise<string[]> {
  const sonuc = [''];
  for (const ad of TEK_DIZINLER) if (await dizinVar(join(kok, ad))) sonuc.push(ad);
  for (const ust of COKLU_DIZINLER) {
    let alt: string[];
    try {
      alt = (await readdir(join(kok, ust), { withFileTypes: true }))
        .filter(g => g.isDirectory() && !g.name.startsWith('.')).map(g => g.name).sort();
    } catch {
      continue;
    }
    for (const a of alt.slice(0, 40)) sonuc.push(`${ust}/${a}`);
  }
  return sonuc;
}

/** Proje kökünü tarar ve otomatik profilleri üretir (kimlikler tekil). */
export async function profilleriAlgila(kok: string): Promise<AlgilamaSonucu> {
  const uyarilar: string[] = [];
  const kokPaket = await paketJsonOku(kok);
  const monorepo = await dosyaVar(join(kok, 'pnpm-workspace.yaml'))
    || (kokPaket?.bagimliliklar.has('turbo') ?? false) || await dosyaVar(join(kok, 'turbo.json'));
  const kokPm = await paketYoneticisiBul([kok]);
  const profiller: CalistirProfili[] = [];
  const kimlikler = new Set<string>();

  for (const goreli of await calismaAlanlari(kok)) {
    const dizin = goreli === '' ? kok : join(kok, goreli);
    const paket = goreli === '' ? kokPaket : await paketJsonOku(dizin);
    const taslaklar: Taslak[] = [];
    if (paket !== null) {
      const yerel = goreli === '' ? kokPm : await paketYoneticisiBul([dizin, kok]);
      const pm = yerel.pm ?? 'npm';
      if (yerel.bun) uyarilar.push(`${goreli || '.'}: bun kurulu değil; npm kullanılıyor`);
      taslaklar.push(...betikProfilleri(paket, pm, goreli === '', monorepo));
    }
    const docker = await dockerProfilleri(dizin);
    taslaklar.push(...docker.profiller);
    uyarilar.push(...docker.uyarilar);
    for (const t of taslaklar) {
      const id = `${onEk(goreli)}${t.id}`;
      if (kimlikler.has(id)) continue;
      kimlikler.add(id);
      const komut = t.komut.replaceAll('{PROFIL}', id);
      profiller.push({ ...t, id, komut, kaynak: 'otomatik', ...(goreli !== '' ? { cwd: goreli } : {}) });
    }
  }
  return { paketYoneticisi: kokPm.pm ?? (kokPaket !== null ? 'npm' : null), profiller, uyarilar };
}

/** Elle profiller aynı kimliği ezer ya da yeni profil ekler (plan §5.1). */
export function profilleriBirlestir(otomatik: readonly CalistirProfili[], elle: readonly CalistirProfili[]): CalistirProfili[] {
  const sonuc = new Map<string, CalistirProfili>();
  for (const p of otomatik) sonuc.set(p.id, p);
  for (const p of elle) sonuc.set(p.id, { ...p, kaynak: 'elle' });
  return [...sonuc.values()];
}

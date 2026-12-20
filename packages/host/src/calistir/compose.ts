// Docker compose dosyası seçimi ve yayınlanan portlar (plan §5.1-5.2). Yalnız okur.
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { CalistirProfili } from '@ofis/contracts';
import { parse } from 'yaml';
import { z } from 'zod';

const COMPOSE_DESENI = /^(docker-)?compose(\.[A-Za-z0-9_-]+)?\.ya?ml$/;
const AZAMI_BOYUT = 512 * 1024;

/** Dizindeki compose dosyalarından birini seçer: geliştirme dosyası öncelikli. */
export function composeDosyasiSec(dosyalar: readonly string[]): string | null {
  const adaylar = dosyalar.filter(d => COMPOSE_DESENI.test(d)).sort();
  if (adaylar.length === 0) return null;
  const dev = adaylar.find(d => /\.(dev|development|local)\.ya?ml$/.test(d));
  const duz = adaylar.find(d => /^(docker-)?compose\.ya?ml$/.test(d));
  return dev ?? duz ?? adaylar[0] ?? null;
}

function portCoz(deger: unknown): number | null {
  if (typeof deger === 'number') return null; // yalnız konteyner portu: yayın yok/rastgele
  if (typeof deger === 'string') {
    // "8080:80", "127.0.0.1:8080:80", "8080:80/tcp", "${PORT:-3000}:3000" (değişkenli → yok sayılır)
    const parca = deger.split('/')[0]?.split(':') ?? [];
    if (parca.length < 2) return null;
    const yayin = parca[parca.length - 2] ?? '';
    const n = /^\d{1,5}$/.test(yayin) ? Number(yayin) : NaN;
    return n > 0 && n < 65536 ? n : null;
  }
  if (typeof deger === 'object' && deger !== null) {
    const yayin = (deger as Record<string, unknown>)['published'];
    const n = typeof yayin === 'number' ? yayin : typeof yayin === 'string' && /^\d{1,5}$/.test(yayin) ? Number(yayin) : NaN;
    return n > 0 && n < 65536 ? n : null;
  }
  return null;
}

/** Compose dosyasındaki yayınlanan host portları (dosya sırasıyla, tekil). */
export async function composePortlari(yol: string): Promise<number[]> {
  try {
    if ((await stat(yol)).size > AZAMI_BOYUT) return [];
    const belge: unknown = parse(await readFile(yol, 'utf8'));
    const servisler = typeof belge === 'object' && belge !== null ? (belge as Record<string, unknown>)['services'] : undefined;
    if (typeof servisler !== 'object' || servisler === null) return [];
    const sonuc: number[] = [];
    for (const servis of Object.values(servisler)) {
      const portlar = typeof servis === 'object' && servis !== null ? (servis as Record<string, unknown>)['ports'] : undefined;
      if (!Array.isArray(portlar)) continue;
      for (const p of portlar) {
        const n = portCoz(p);
        if (n !== null && !sonuc.includes(n)) sonuc.push(n);
      }
    }
    return sonuc;
  } catch {
    return [];
  }
}

/** Basit kabuk sözcükleme: boşlukla ayırır, '…' ve "…" içini tek sözcük tutar; işleçler ayrı sözcük. */
function sozcukle(komut: string): string[] {
  const sonuc: string[] = [];
  let cari = '';
  let var_ = false;
  for (let i = 0; i < komut.length; i++) {
    const c = komut[i] ?? '';
    if (c === "'" || c === '"') {
      const son = komut.indexOf(c, i + 1);
      if (son === -1) return [];
      cari += komut.slice(i + 1, son);
      var_ = true;
      i = son;
    } else if (/\s/.test(c) || c === ';' || c === '|' || c === '&') {
      if (var_) sonuc.push(cari);
      cari = '';
      var_ = false;
      if (!/\s/.test(c)) sonuc.push(c);
    } else {
      cari += c;
      var_ = true;
    }
  }
  if (var_) sonuc.push(cari);
  return sonuc;
}

const DEGERLI_GENEL = new Set(['-f', '--file', '-p', '--project-name', '--project-directory', '--env-file', '--profile']);

export interface ComposeCagrisi {
  /** `docker compose` ile alt komut arasındaki genel bayraklar (dosya, proje adı...). */
  genel: string[];
  /** `up -d` / `--detach`: süreç biter, konteynerler arka planda sürer. */
  ayrik: boolean;
}

/**
 * Komut satırındaki `docker compose … up` (ya da `docker-compose`) çağrısını bulur; boşluklu ve
 * alıntılı `-f` yolları korunur. compose `up` yoksa null.
 */
export function composeCagrisiBul(komut: string): ComposeCagrisi | null {
  const t = sozcukle(komut);
  for (let i = 0; i < t.length; i++) {
    const n = t[i] === 'docker' && t[i + 1] === 'compose' ? i + 2 : t[i] === 'docker-compose' ? i + 1 : -1;
    if (n === -1) continue;
    const genel: string[] = [];
    let j = n;
    for (; j < t.length && t[j]?.startsWith('-'); j++) {
      const b = t[j] ?? '';
      genel.push(b);
      if (DEGERLI_GENEL.has(b) && t[j + 1] !== undefined) genel.push(t[++j] ?? '');
    }
    if (t[j] !== 'up') continue;
    const ayrik = t.slice(j + 1).findIndex(x => /^[;|&]$/.test(x));
    const bayraklar = t.slice(j + 1, ayrik === -1 ? undefined : j + 1 + ayrik);
    return { genel, ayrik: bayraklar.some(b => b === '--detach' || /^-[A-Za-z]*d[A-Za-z]*$/.test(b)) };
  }
  return null;
}

/** Başlatmada saklanan compose hedefi: dizin + genel bayraklar (-f/-p/...) + ayrık (`up -d`) mı. */
const ComposeHedefiSemasi = z.discriminatedUnion('tur', [
  z.object({ tur: z.literal('yok') }),
  z.object({ tur: z.literal('compose'), dizin: z.string().min(1), genel: z.array(z.string()), ayrik: z.boolean() }),
]);
export type ComposeHedefi = z.infer<typeof ComposeHedefiSemasi>;

export function composeHedefiOlustur(kok: string, profil: CalistirProfili): ComposeHedefi {
  const cagri = composeCagrisiBul(profil.komut);
  if (cagri === null && profil.tur !== 'docker-compose') return { tur: 'yok' };
  return { tur: 'compose', dizin: resolve(kok, profil.cwd ?? '.'), genel: cagri?.genel ?? [], ayrik: cagri?.ayrik ?? false };
}

/** Saklanan hedef; NULL ya da bozuk kayıt → null (bilinmiyor). */
export function composeHedefiOku(kayit: string | null | undefined): ComposeHedefi | null {
  if (kayit === null || kayit === undefined) return null;
  try {
    const v = ComposeHedefiSemasi.safeParse(JSON.parse(kayit));
    return v.success ? v.data : null;
  } catch {
    return null;
  }
}

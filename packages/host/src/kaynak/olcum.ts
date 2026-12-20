// Saf kaynak ölçümü ve sysctl çıktı ayrıştırma (macOS): bellek baskı düzeyi, takas, disk boş alanı, host RSS.
// os.freemem() kullanılmaz (macOS'ta yanıltıcı). Hata/okunamayan değer null döner, asla fırlatmaz.
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SYSCTL_YOLU = '/usr/sbin/sysctl';
export const SYSCTL_ZAMAN_ASIMI_MS = 2_000;

export interface TakasOlcumu {
  readonly kullanilanBayt: number;
  readonly toplamBayt: number;
}

export interface HamKaynakOlcumu {
  readonly basincDuzeyi: number | null;
  readonly takasKullanilanBayt: number | null;
  readonly takasToplamBayt: number | null;
  readonly bosBayt: number | null;
  readonly rssBayt: number;
}

export type KomutCalistirici = (komut: string, args: readonly string[], zamanAsimiMs: number) => Promise<string>;
export type StatfsOkuyucu = (yol: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }>;

export interface OlcumDikisleri {
  komut?: KomutCalistirici;
  statfs?: StatfsOkuyucu;
  rss?: () => number;
  platform?: NodeJS.Platform;
  zamanAsimiMs?: number;
}

const BIRIM_CARPANLARI: Readonly<Record<string, number>> = {
  B: 1,
  K: 1024,
  M: 1024 ** 2,
  G: 1024 ** 3,
  T: 1024 ** 4,
};

/** `sysctl -n kern.memorystatus_vm_pressure_level` çıktısı: yalnız 1 (normal), 2 (uyarı) ya da 4 (kritik). */
export function basincDuzeyiAyristir(cikti: string): number | null {
  const temiz = cikti.trim();
  if (!/^\d+$/.test(temiz)) return null;
  const deger = Number(temiz);
  return deger === 1 || deger === 2 || deger === 4 ? deger : null;
}

function boyutAyristir(metin: string | undefined): number | null {
  if (metin === undefined) return null;
  const m = /^(\d+(?:\.\d+)?)([BKMGT])$/i.exec(metin.trim());
  if (m === null) return null;
  const sayi = Number(m[1]);
  const carpan = BIRIM_CARPANLARI[(m[2] ?? '').toUpperCase()];
  if (!Number.isFinite(sayi) || sayi < 0 || carpan === undefined) return null;
  const bayt = Math.round(sayi * carpan);
  return Number.isSafeInteger(bayt) && bayt >= 0 ? bayt : null;
}

/**
 * `sysctl -n vm.swapusage` çıktısı: `total = 3072.00M  used = 2076.50M  free = 995.50M  (encrypted)`.
 * Okunamazsa null döner.
 */
export function takasAyristir(cikti: string): TakasOlcumu | null {
  const toplam = /\btotal\s*=\s*([0-9.]+[BKMGT])/i.exec(cikti)?.[1];
  const kullanilan = /\bused\s*=\s*([0-9.]+[BKMGT])/i.exec(cikti)?.[1];
  const toplamBayt = boyutAyristir(toplam);
  const kullanilanBayt = boyutAyristir(kullanilan);
  if (toplamBayt === null || kullanilanBayt === null) return null;
  return { kullanilanBayt, toplamBayt };
}

async function varsayilanKomut(komut: string, args: readonly string[], zamanAsimiMs: number): Promise<string> {
  const { stdout } = await execFileAsync(komut, [...args], {
    timeout: zamanAsimiMs,
    maxBuffer: 64 * 1024,
    encoding: 'utf8',
  });
  return stdout;
}

function guvenliRss(oku: () => number): number {
  try {
    const d = Math.round(oku());
    return Number.isSafeInteger(d) && d >= 0 ? d : 0;
  } catch {
    return 0;
  }
}

async function guvenliStatfs(yol: string, oku: StatfsOkuyucu, zamanAsimiMs: number): Promise<number | null> {
  let zamanlayici: ReturnType<typeof setTimeout> | null = null;
  try {
    const s = await Promise.race([
      oku(yol),
      new Promise<never>((_, reddet) => {
        zamanlayici = setTimeout(() => reddet(new Error('statfs zaman aşımı')), zamanAsimiMs);
        zamanlayici.unref();
      }),
    ]);
    const bos = Math.floor(Number(s.bavail) * Number(s.bsize));
    return Number.isSafeInteger(bos) && bos >= 0 ? bos : null;
  } catch {
    return null;
  } finally {
    if (zamanlayici !== null) clearTimeout(zamanlayici);
  }
}

/** Tek `sysctl -n kern.memorystatus_vm_pressure_level vm.swapusage` çıktısını ayrıştırır. */
export function sysctlCiktisiAyristir(cikti: string): { basincDuzeyi: number | null; takas: TakasOlcumu | null } {
  const satirlar = cikti.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.length > 0);
  const basincDuzeyi = satirlar[0] === undefined ? null : basincDuzeyiAyristir(satirlar[0]);
  const takas = satirlar.length > 1 ? takasAyristir(satirlar.slice(1).join('\n')) : null;
  return { basincDuzeyi, takas };
}

/** Tek ölçüm turu: tek sysctl (≤ 2 sn), zaman aşımlı statfs ve süreç RSS. Hiçbir hata fırlatmaz. */
export async function kaynakOlc(veriDizini: string, dikis: OlcumDikisleri = {}): Promise<HamKaynakOlcumu> {
  const platform = dikis.platform ?? process.platform;
  const komut = dikis.komut ?? varsayilanKomut;
  const statfsOku = dikis.statfs ?? ((yol: string) => statfs(yol));
  const rssOku = dikis.rss ?? (() => process.memoryUsage().rss);
  const zamanAsimi = Math.min(dikis.zamanAsimiMs ?? SYSCTL_ZAMAN_ASIMI_MS, SYSCTL_ZAMAN_ASIMI_MS);

  const sysctlOku = async (): Promise<string | null> => {
    if (platform !== 'darwin') return null;
    try {
      return await komut(SYSCTL_YOLU, ['-n', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage'], zamanAsimi);
    } catch {
      return null;
    }
  };

  const [sysctlHam, bosBayt] = await Promise.all([
    sysctlOku(),
    guvenliStatfs(veriDizini, statfsOku, zamanAsimi),
  ]);

  const { basincDuzeyi, takas } = sysctlHam === null
    ? { basincDuzeyi: null, takas: null }
    : sysctlCiktisiAyristir(sysctlHam);
  return {
    basincDuzeyi,
    takasKullanilanBayt: takas?.kullanilanBayt ?? null,
    takasToplamBayt: takas?.toplamBayt ?? null,
    bosBayt,
    rssBayt: guvenliRss(rssOku),
  };
}

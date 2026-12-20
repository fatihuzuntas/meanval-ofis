// agy oturumluk --settings dosyası ve kalkan ask kuralları (plan §6.5, §7.3; spike S3).
// Global ~/.gemini/antigravity-cli/settings.json dosyasına ASLA dokunulmaz.
import { constants } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TasiyiciYetenekleri } from '@ofis/contracts';
import { agyAskKurallari } from '../../kalkan/desenler.js';
import { ozelDizinHazirla } from '../../yollar.js';

/**
 * S3 §0: Global ayardaki deny komutları. Oturumluk --settings bunu kaldıramaz;
 * ofis bu komutları "kapalı" rozetiyle gösterir ve gerektiğinde host yürütür.
 */
export const AGY_KAPALI_KOMUTLAR = [
  'git push',
  'git reset',
  'git clean',
  'git stash',
  'git checkout --',
  'rm -rf',
  'sudo',
  'ssh',
  'scp',
] as const;

export type AgyYetenekleri = TasiyiciYetenekleri & {
  readonly kapaliKomutlar: readonly string[];
};

/** S3 kanıtlı taşıyıcı yetenekleri: sandbox BypassSandbox ile aşılır, kota yüzdesi bilinmiyor. */
export const AGY_YETENEKLERI: AgyYetenekleri = {
  kosuIciOnay: false,
  aracOlaylari: true,
  resume: true,
  usage: true,
  kotaYuzdesi: false,
  osSandbox: false,
  kapaliKomutlar: AGY_KAPALI_KOMUTLAR,
};

/**
 * Plan §7.2 dış eylem kalkanı için varsayılan agy ask kuralları.
 * S3 §2: sondaki `*` agy'de eşleşmez (`command(önek)` argümanlarla önek eşleşir).
 */
export const VARSAYILAN_KALKAN_ASK_KURALLARI: readonly string[] = agyAskKurallari({});
export const AGY_MCP_IZNI = 'mcp(*)';

export interface AgyOturumAyarlari {
  permissions: {
    allow?: string[];
    ask: string[];
  };
}

export interface OturumAyarDosyasi {
  readonly yol: string;
  temizle(): Promise<void>;
}

const RUN_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * Kural sözdizimini doğrular. S3 §2: `command(önek*)` sessizce eşleşmediği için reddedilir;
 * `command(regex:...)` içinde `*` serbesttir.
 */
export function askKuraliDogrula(kural: string): string {
  const temiz = kural.trim();
  if (temiz.length === 0) throw new Error('Boş agy ask kuralı geçersiz');
  const eslesme = /^command\((.+)\)$/.exec(temiz);
  if (eslesme) {
    const ic = eslesme[1]?.trim() ?? '';
    if (ic.length === 0) throw new Error('Boş command() kuralı geçersiz');
    if (ic.startsWith('regex:')) {
      const desen = ic.slice('regex:'.length);
      if (desen.length === 0) throw new Error('Boş regex ask kuralı geçersiz');
      // Geçersiz düzenli ifade başlangıçta yakalansın.
      new RegExp(desen);
      return temiz;
    }
    if (ic.endsWith('*')) {
      throw new Error(`agy command() kuralında sondaki '*' eşleşmez (S3): ${temiz}`);
    }
    return temiz;
  }
  if (/^mcp\([^)\r\n]+\)$/.test(temiz)) return temiz;
  throw new Error(`Desteklenmeyen agy ask kuralı biçimi: ${temiz}`);
}

export function oturumAyarlariOlustur(sec: {
  kalkan: boolean;
  tamErisim?: boolean;
  ekAskKurallari?: readonly string[];
  temelAskKurallari?: readonly string[];
}): AgyOturumAyarlari | null {
  // Kalkan kapalı + tam erişim: kullanıcı MCP'leri sorusuz (tam yetki K1); varsayılan güvenli taraf (null).
  if (!sec.kalkan) return sec.tamErisim === true ? { permissions: { allow: [AGY_MCP_IZNI], ask: [] } } : null;
  const birlesik = [...(sec.temelAskKurallari ?? VARSAYILAN_KALKAN_ASK_KURALLARI), ...(sec.ekAskKurallari ?? [])];
  const tekrarsiz: string[] = [];
  const goruldu = new Set<string>();
  for (const ham of birlesik) {
    const gecerli = askKuraliDogrula(ham);
    if (!goruldu.has(gecerli)) {
      goruldu.add(gecerli);
      tekrarsiz.push(gecerli);
    }
  }
  return { permissions: { ask: tekrarsiz } };
}

/** Koşuya özel 0600 --settings JSON dosyası yazar; temizle() ile silinir. */
export async function oturumAyarDosyasiYaz(
  ayar: AgyOturumAyarlari,
  runId: string,
  ayarDizini?: string,
): Promise<OturumAyarDosyasi> {
  if (!RUN_ID_DESENI.test(runId)) throw new Error('Geçersiz runId (ayar dosyası yolu)');
  const dizin = ayarDizini ?? await mkdtemp(join(tmpdir(), 'ofis-agy-'));
  const yol = join(dizin, `agy-settings-${runId}-${process.pid}-${Date.now()}.json`);
  let olusturuldu = false;
  const temizle = async () => {
    if (ayarDizini === undefined) await rm(dizin, { recursive: true, force: true }).catch(() => undefined);
    else if (olusturuldu) await rm(yol, { force: true }).catch(() => undefined);
  };
  try {
    await ozelDizinHazirla(dizin);
    const dosya = await open(yol, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    olusturuldu = true;
    try {
      await dosya.chmod(0o600);
      await dosya.writeFile(`${JSON.stringify(ayar, null, 2)}\n`);
    } finally {
      await dosya.close();
    }
  } catch (hata) {
    await temizle();
    throw hata;
  }
  let silindi = false;
  return {
    yol,
    async temizle(): Promise<void> {
      if (silindi) return;
      silindi = true;
      await temizle();
    },
  };
}

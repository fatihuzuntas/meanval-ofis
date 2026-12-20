import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { ozelDizinHazirla } from './yollar.js';

const ikililer = ['node', 'claude', 'codex', 'agy', 'pnpm', 'npm', 'git', 'gh', 'docker'] as const;
type Ikili = (typeof ikililer)[number];
export type Calistirici = (dosya: string, argumanlar: string[], ortam?: NodeJS.ProcessEnv) => Promise<string>;
export type Runtime = {
  path: string;
  ortam?: Record<string, string>;
  binler: Record<Ikili, string | null>;
  surumler: Record<Ikili, string | null>;
};
export type RuntimeSonucu = { ok: true; runtime: Runtime } | { ok: false; neden: 'node_surumu' };

// packages/host/src/surec/ortam.ts izin listesiyle uyumlu: geliştirici araçları ve ssh-agent
// host üzerinden ajanlara ulaşır; sağlayıcı anahtarları ve sırlar asla alınmaz (plan §3.3, §8.2).
const TEMEL_ORTAM = new Set([
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'TERM',
  'TMPDIR',
  '__CF_USER_TEXT_ENCODING',
  'SSH_AUTH_SOCK',
  'NVM_DIR',
  'NVM_BIN',
  'PNPM_HOME',
  'COLORTERM',
  'EDITOR',
  'VISUAL',
  'HOMEBREW_PREFIX',
  'HOMEBREW_CELLAR',
  'GOPATH',
  'CARGO_HOME',
  'JAVA_HOME',
]);

function yasakOrtamMi(buyuk: string): boolean {
  return (
    /^(OFIS_|TELEGRAM_|COOLIFY_|ELECTRON_|DYLD_)/.test(buyuk) ||
    /HOST.*TOKEN|TOKEN.*HOST/.test(buyuk) ||
    buyuk === 'NODE_OPTIONS' ||
    buyuk === 'LD_PRELOAD'
  );
}

function gizliOrtamMi(buyuk: string): boolean {
  return /TOKEN|SECRET|KEY|PASS|PWD|AUTH|CREDENTIAL|COOKIE|SESSION/.test(buyuk);
}

/** PATH dışındaki ortam değişkeni adı izinli ve sırsız mı? */
export function izinliOrtamAdiMi(ad: string): boolean {
  const buyuk = ad.toUpperCase();
  if (buyuk === 'PATH' || yasakOrtamMi(buyuk)) return false;
  if (!(TEMEL_ORTAM.has(buyuk) || buyuk.startsWith('LC_') || buyuk.startsWith('XDG_'))) return false;
  return !gizliOrtamMi(buyuk) || buyuk === 'SSH_AUTH_SOCK';
}

/** İzinli ortam değişkenlerini tek satırlı, sırsız sözlük olarak süzer. */
export function guvenliOrtamSuz(kaynak: Readonly<Record<string, unknown>>): Record<string, string> {
  const sonuc: Record<string, string> = {};
  for (const [ad, deger] of Object.entries(kaynak)) {
    if (typeof deger !== 'string' || deger.length === 0 || /[\r\n\0]/.test(deger)) continue;
    if (izinliOrtamAdiMi(ad)) sonuc[ad] = deger;
  }
  return sonuc;
}

const execFileAsync = promisify(execFile);
const varsayilanCalistirici: Calistirici = async (dosya, argumanlar, ortam) => {
  const sonuc = await execFileAsync(dosya, argumanlar, { env: ortam, timeout: 5000, killSignal: 'SIGKILL' });
  return sonuc.stdout;
};

const ENV_KOMUTU =
  'printf "OFIS_ENV_BEGIN\\0"; for k in ${(k)parameters[(R)*export*]}; do printf "%s=%s\\0" "$k" "${(P)k}"; done; printf "OFIS_ENV_END\\0"';

function sinirliDeger(cikti: string, tur: 'PATH' | 'BIN'): string | null {
  const bas = `OFIS_${tur}_BEGIN\0`;
  const son = `\0OFIS_${tur}_END\0`;
  const baslangic = cikti.lastIndexOf(bas);
  if (baslangic < 0) return null;
  const deger = cikti.slice(baslangic + bas.length);
  const bitis = deger.indexOf(son);
  if (bitis < 0 || deger.slice(0, bitis).includes('\0')) return null;
  return deger.slice(0, bitis);
}

function ortamCoz(cikti: string): Record<string, string> {
  const bas = 'OFIS_ENV_BEGIN\0';
  const son = 'OFIS_ENV_END\0';
  const baslangic = cikti.lastIndexOf(bas);
  if (baslangic < 0) return {};
  const kalan = cikti.slice(baslangic + bas.length);
  const bitis = kalan.indexOf(son);
  if (bitis < 0) return {};
  const ham: Record<string, string> = {};
  for (const parca of kalan.slice(0, bitis).split('\0')) {
    const esit = parca.indexOf('=');
    if (esit <= 0) continue;
    ham[parca.slice(0, esit)] = parca.slice(esit + 1);
  }
  return guvenliOrtamSuz(ham);
}

export async function runtimeKesfet(
  dosya: string,
  calistir: Calistirici = varsayilanCalistirici,
): Promise<RuntimeSonucu> {
  const kabukOrtami = { HOME: process.env.HOME, PATH: process.env.PATH, USER: process.env.USER, SHELL: process.env.SHELL };
  const env = await calistir('/bin/zsh', ['-lc', `printf 'OFIS_PATH_BEGIN\\0%s\\0OFIS_PATH_END\\0' "$PATH"`], kabukOrtami);
  const bulunanPath = sinirliDeger(env, 'PATH');
  const path = bulunanPath && !/[\r\n]/.test(bulunanPath) ? bulunanPath : '';
  let ortam: Record<string, string> = {};
  try {
    ortam = ortamCoz(await calistir('/bin/zsh', ['-lc', ENV_KOMUTU], kabukOrtami));
  } catch {
    // Login kabuğu ek ortamı okunamazsa yalnız PATH ile sürülür.
  }
  const binler = {} as Record<Ikili, string | null>;
  const surumler = {} as Record<Ikili, string | null>;
  for (const ikili of ikililer) {
    let yol: string | null = null;
    try {
      const cikti = await calistir('/bin/zsh', ['-lc', `printf 'OFIS_BIN_BEGIN\\0%s\\0OFIS_BIN_END\\0' "$(command -v ${ikili})"`], kabukOrtami);
      const bulunan = sinirliDeger(cikti, 'BIN');
      if (bulunan && isAbsolute(bulunan) && !/[\r\n]/.test(bulunan)) yol = bulunan;
    } catch {
      // Eksik ikili desteklenir.
    }
    binler[ikili] = yol;
    surumler[ikili] = null;
    if (yol !== null) {
      try {
        const cikti = await calistir(yol, ['--version'], { PATH: path, HOME: process.env.HOME });
        surumler[ikili] = cikti.match(/(?:^|[^\d])v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/)?.[1] ?? null;
      } catch {
        // Sürümü okunamayan ikili bilinmiyor olarak kalır.
      }
    }
  }
  if (surumler.node?.split('.')[0] !== '24') return { ok: false, neden: 'node_surumu' };
  const runtime: Runtime = {
    path,
    ...(Object.keys(ortam).length > 0 ? { ortam } : {}),
    binler,
    surumler,
  };
  await ozelDizinHazirla(dirname(dosya));
  const gecici = join(dirname(dosya), `.runtime-${randomUUID()}.tmp`);
  try {
    const tutamac = await open(
      gecici,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await tutamac.writeFile(`${JSON.stringify(runtime, null, 2)}\n`, 'utf8');
      await tutamac.chmod(0o600);
    } finally {
      await tutamac.close();
    }
    await rename(gecici, dosya);
  } finally {
    await unlink(gecici).catch(() => undefined);
  }
  return { ok: true, runtime };
}

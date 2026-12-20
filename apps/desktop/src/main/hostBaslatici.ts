// Host sürecini başlatma (plan §3.1, §3.3, §10.1): runtime.json'daki sistem Node 24 ile detached
// spawn + unref; çıktı loglar/host.log'a. main iş mantığı taşımaz, ofis.yaml okumaz.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { VekilHatasi, type HostBaslatmaSecenekleri } from './hostVekili.js';
import { guvenliOrtamSuz, runtimeKesfet, type RuntimeSonucu } from './runtime.js';
import { ozelDizinHazirla, type IstemciYollari } from './yollar.js';

export interface HostGirisSecenekleri {
  paketli: boolean;
  /** Geliştirmede `app.getAppPath()` (apps/desktop). */
  uygulamaYolu: string;
  /** Paketlemede `process.resourcesPath`. */
  kaynaklarYolu: string;
}

/**
 * Host giriş dosyasının tek kaynağı. Paketli: `pnpm paket` host'u esbuild ile tek dosyaya
 * (packages/host/esbuild.config.mjs) paketleyip asar DIŞINA `Resources/host/host.mjs` olarak koyar;
 * Claude Agent SDK ve gömülü ikilisi yanındaki `node_modules`'tedir (sistem Node'u asar okuyamaz).
 */
export function hostGirisYolu(sec: HostGirisSecenekleri): string {
  if (sec.paketli) return join(sec.kaynaklarYolu, 'host', 'host.mjs');
  return resolve(sec.uygulamaYolu, '..', '..', 'packages', 'host', 'dist', 'main.js');
}

/** tsc çıktısında `.js` ağacı, sıralı; `paket/` (esbuild çıktısı) ve `node_modules` girmez. */
async function jsDosyalari(kok: string, alt = ''): Promise<string[]> {
  const sonuc: string[] = [];
  const girdiler = (await readdir(join(kok, alt), { withFileTypes: true }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const g of girdiler) {
    const goreli = alt === '' ? g.name : `${alt}/${g.name}`;
    if (g.isDirectory()) {
      if (alt === '' && g.name === 'paket') continue;
      if (g.name !== 'node_modules') sonuc.push(...(await jsDosyalari(kok, goreli)));
    } else if (g.isFile() && g.name.endsWith('.js')) sonuc.push(goreli);
  }
  return sonuc;
}

/** Paket kökündeki `package.json` bağımlılıklarından `@ofis/*` adları, sıralı; okunamazsa boş. */
async function workspaceBagimliliklari(paketKok: string): Promise<string[]> {
  try {
    const ham: unknown = JSON.parse(await readFile(join(paketKok, 'package.json'), 'utf8'));
    const bag = typeof ham === 'object' && ham !== null ? (ham as Record<string, unknown>)['dependencies'] : undefined;
    if (typeof bag !== 'object' || bag === null) return [];
    return Object.keys(bag).filter(ad => ad.startsWith('@ofis/')).sort();
  } catch {
    return [];
  }
}

/**
 * Başlatılacak host girişinin sürümü (kusur 30): host `main.ts` `dosyaSurumu` ile aynı biçim
 * (`icerik-<sha256 ilk 16 hex>`). Paketli `host.mjs` tek dosya özeti; geliştirmedeki `dist/main.js` (tsc
 * dosya başına çıktı) için tüm dist `.js` ağacının özeti (F8); host'un `@ofis/*` bağımlılıklarının `dist` `.js`
 * ağacı da `<ad>/<yol>` önekiyle eklenir. Okunamazsa null (karşılaştırma yapılmaz).
 */
export async function hostGirisSurumu(yol: string): Promise<string | null> {
  try {
    const ozet = createHash('sha256');
    if (!yol.endsWith('.js')) ozet.update(await readFile(yol));
    else {
      if (!(await stat(yol)).isFile()) return null;
      const kok = dirname(yol);
      for (const goreli of await jsDosyalari(kok)) ozet.update(`${goreli}\0`).update(await readFile(join(kok, goreli))).update('\0');
      const paketKok = dirname(kok);
      for (const ad of await workspaceBagimliliklari(paketKok)) {
        const bagDist = join(paketKok, 'node_modules', ad, 'dist');
        if (!(await stat(bagDist).catch(() => null))?.isDirectory()) continue;
        for (const goreli of await jsDosyalari(bagDist)) {
          ozet.update(`${ad}/${goreli}\0`).update(await readFile(join(bagDist, goreli))).update('\0');
        }
      }
    }
    return `icerik-${ozet.digest('hex').slice(0, 16)}`;
  } catch {
    return null;
  }
}

/** Bağlanılan host, bu uygulamanın başlatacağı girişten farklı derlemeyse true (eski detached host). */
export function hostSurumuEskiMi(calisan: string, beklenen: string | null): boolean {
  return beklenen !== null && calisan !== beklenen;
}

/**
 * Host için temiz ortam: login kabuğunun izinli araç değişkenleri + canlı süreç ortamı + runtime PATH'i.
 * OFIS_/ELECTRON_/DYLD_/NODE_OPTIONS ve sırlar her iki kaynaktan da elenir (plan §3.3, §8.2).
 */
export function hostOrtami(
  kaynak: NodeJS.ProcessEnv,
  path: string,
  tabanOrtam?: Readonly<Record<string, string>>,
): NodeJS.ProcessEnv {
  const sonuc: NodeJS.ProcessEnv = tabanOrtam !== undefined ? guvenliOrtamSuz(tabanOrtam) : {};
  Object.assign(sonuc, guvenliOrtamSuz(kaynak));
  sonuc['PATH'] = path.length > 0 ? path : '/usr/bin:/bin';
  return sonuc;
}

export interface NodeBilgisi {
  node: string;
  path: string;
  ortam?: Record<string, string>;
}

function nesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

/** runtime.json'dan Node 24 yolunu ve izinli login ortamını okur; dosya yoksa/bozuksa null. */
export async function runtimeOku(dosya: string): Promise<NodeBilgisi | null> {
  let ham: unknown;
  try {
    ham = JSON.parse(await readFile(dosya, 'utf8')) as unknown;
  } catch {
    return null;
  }
  if (!nesneMi(ham) || !nesneMi(ham['binler']) || !nesneMi(ham['surumler'])) return null;
  const node = ham['binler']['node'];
  const surum = ham['surumler']['node'];
  const path = typeof ham['path'] === 'string' ? ham['path'] : '';
  const ortam = nesneMi(ham['ortam']) ? guvenliOrtamSuz(ham['ortam']) : {};
  if (typeof node !== 'string' || !isAbsolute(node)) return null;
  if (typeof surum !== 'string' || surum.split('.')[0] !== '24') return null;
  try {
    await access(node, constants.X_OK);
  } catch {
    return null;
  }
  return Object.keys(ortam).length > 0 ? { node, path, ortam } : { node, path };
}

export type Kesifci = (dosya: string) => Promise<RuntimeSonucu>;

export interface NodeBulSecenekleri {
  /** Bayat runtime.json'ı atlayıp keşfi zorlar (§3.3). */
  zorlaKesfet?: boolean;
}

/** Önce runtime.json; olmazsa (veya zorlaKesfet açıksa) yeniden keşif (§3.3). */
export async function nodeBul(
  dosya: string,
  kesfet: Kesifci = runtimeKesfet,
  sec: NodeBulSecenekleri = {},
): Promise<NodeBilgisi | null> {
  if (sec.zorlaKesfet !== true) {
    const mevcut = await runtimeOku(dosya);
    if (mevcut !== null) return mevcut;
  }
  const sonuc = await kesfet(dosya);
  if (!sonuc.ok || sonuc.runtime.binler.node === null) {
    // Bayat runtime.json sonraki açılışta yanlış Node sürümünü tekrar seçtirmesin.
    await unlink(dosya).catch(() => undefined);
    return null;
  }
  const ortam = sonuc.runtime.ortam !== undefined ? guvenliOrtamSuz(sonuc.runtime.ortam) : {};
  return Object.keys(ortam).length > 0
    ? { node: sonuc.runtime.binler.node, path: sonuc.runtime.path, ortam }
    : { node: sonuc.runtime.binler.node, path: sonuc.runtime.path };
}

export interface SurecSecenekleri {
  node: string;
  hostGiris: string;
  veriDizini: string;
  logDizini: string;
  logYolu: string;
  ortam: NodeJS.ProcessEnv;
  /** Geliştirme kipinde host'a `--gelistirme` bayrağı geçirilir (plan §10.1, v4 §27.0). */
  gelistirme?: boolean;
  /** Testler için: giriş dosyasından önce eklenecek Node bayrakları. */
  onArgumanlar?: readonly string[];
}

export function hostArgumanlari(
  sec: Pick<SurecSecenekleri, 'hostGiris' | 'veriDizini' | 'gelistirme' | 'onArgumanlar'>,
): string[] {
  return [
    ...(sec.onArgumanlar ?? []),
    '--disable-warning=ExperimentalWarning',
    sec.hostGiris,
    '--veri-dizini',
    sec.veriDizini,
    ...(sec.gelistirme === true ? ['--gelistirme'] : []),
  ];
}

export const HOST_LOG_AZAMI_BAYT = 10 * 1024 * 1024;
/** Log yolu başına tek uçuş: eşzamanlı başlatmada ikinci rename yeni logu `.1` üstüne yazmaz. */
const dondurmeUcuslari = new Map<string, Promise<void>>();

/** Açılışta log dosyası 10 MiB üstündeyse `host.log.1`'e taşır (eskisi silinir); tek uçuş, hata sessiz. */
export function hostLogDondur(logYolu: string, azamiBayt = HOST_LOG_AZAMI_BAYT): Promise<void> {
  const anahtar = resolve(logYolu);
  const suren = dondurmeUcuslari.get(anahtar);
  if (suren !== undefined) return suren;
  const is = (async (): Promise<void> => {
    try {
      const bilgi = await lstat(logYolu);
      if (!bilgi.isFile() || bilgi.size <= azamiBayt) return;
      await rename(logYolu, `${logYolu}.1`);
    } catch {
      // dosya yok ya da taşınamadı: açılışı engellemez
    }
  })().finally(() => {
    if (dondurmeUcuslari.get(anahtar) === is) dondurmeUcuslari.delete(anahtar);
  });
  dondurmeUcuslari.set(anahtar, is);
  return is;
}

/** Host'u detached başlatır, `unref` eder ve pid döndürür. Bağlanmayı beklemez. */
export async function hostSureciBaslat(sec: SurecSecenekleri): Promise<number> {
  await ozelDizinHazirla(sec.veriDizini);
  await ozelDizinHazirla(sec.logDizini);
  await hostLogDondur(sec.logYolu);
  const log = await open(sec.logYolu, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    await log.chmod(0o600);
    const argumanlar = hostArgumanlari(sec);
    const cocuk = spawn(sec.node, argumanlar, {
      detached: true,
      stdio: ['ignore', log.fd, log.fd],
      env: sec.ortam,
      cwd: sec.veriDizini,
    });
    const pid = await new Promise<number>((coz, reddet) => {
      cocuk.once('error', reddet);
      cocuk.once('spawn', () => {
        cocuk.off('error', reddet);
        if (cocuk.pid === undefined) reddet(new Error('Host pid alınamadı'));
        else coz(cocuk.pid);
      });
    });
    cocuk.on('error', () => undefined);
    cocuk.unref();
    return pid;
  } finally {
    await log.close();
  }
}

export interface BaslaticiSecenekleri {
  yollar: IstemciYollari;
  giris: HostGirisSecenekleri;
  gelistirme?: boolean;
  ortam?: NodeJS.ProcessEnv;
  kesfet?: Kesifci;
  gunluk?: (mesaj: string) => void;
}

/** HostVekili'nin `hostuBaslat` seçeneği için hazır fonksiyon üretir. */
export function hostBaslatici(sec: BaslaticiSecenekleri): (baslatSec?: HostBaslatmaSecenekleri) => Promise<void> {
  const gelistirme = sec.gelistirme ?? !sec.giris.paketli;
  return async (baslatSec?: HostBaslatmaSecenekleri) => {
    const bilgi = await nodeBul(sec.yollar.runtime, sec.kesfet, {
      ...(baslatSec?.runtimeYenile === true ? { zorlaKesfet: true } : {}),
    });
    if (bilgi === null) {
      throw new VekilHatasi('node_surumu', 'Node 24 bulunamadı; Node 24 kurup yeniden deneyin');
    }
    const hostGiris = hostGirisYolu(sec.giris);
    try {
      await access(hostGiris, constants.R_OK);
    } catch {
      throw new Error(`Host girişi yok: ${hostGiris} (önce pnpm --filter @ofis/host build)`);
    }
    const pid = await hostSureciBaslat({
      node: bilgi.node,
      hostGiris,
      veriDizini: sec.yollar.veri,
      logDizini: sec.yollar.loglar,
      logYolu: sec.yollar.hostLog,
      ortam: hostOrtami(sec.ortam ?? process.env, bilgi.path, bilgi.ortam),
      gelistirme,
    });
    sec.gunluk?.(`host başlatıldı pid=${pid} giriş=${hostGiris}`);
  };
}

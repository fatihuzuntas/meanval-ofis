// Host ve istemcilerin (main, kanca, testler) tek yol kaynağı (plan §10.1).
import { createHash } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { chmod, lstat, mkdir, open, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** macOS `sun_path` 104 bayttır; NUL sonlandırıcı dahil, yol en çok 103 bayt olabilir. */
export const SOKET_YOLU_SINIRI = 104;

export interface YolSecenekleri {
  gelistirme?: boolean;
  ev?: string;
  ortam?: NodeJS.ProcessEnv;
  uid?: number;
  geciciDizin?: string;
  /** `--veri-dizini` gibi açık geçersiz kılma; `OFIS_VERI_DIZINI`'dan önce gelir. */
  veri?: string;
}

export interface OfisYollari {
  /** Geliştirme ad alanı mı (YAML yolu, Keychain ad alanı, Telegram varsayılanı buna bağlanır). */
  gelistirme: boolean;
  veri: string;
  ofisYaml: string;
  ofisDb: string;
  kisiselDb: string;
  hostSock: string;
  soketDizini: string;
  hostPid: string;
  /** Süreç ömrüne bağlı işletim sistemi kilidi (SQLite dışlayıcı kilit dosyası). */
  hostLock: string;
  hostToken: string;
  runtime: string;
  loglar: string;
  /** Koşu başına git kanca dizinlerinin kökü (plan §7.4); global git config'e yazılmaz. */
  gitKanca: string;
}

export function yollariBelirle(secenekler: YolSecenekleri = {}): OfisYollari {
  const ev = secenekler.ev ?? homedir();
  const ortam = secenekler.ortam ?? process.env;
  const ad = secenekler.gelistirme === true ? 'MeanvalOfis-gelistirme' : 'MeanvalOfis';
  const veri = resolve(
    bosDegilse(secenekler.veri) ?? bosDegilse(ortam['OFIS_VERI_DIZINI']) ?? join(ev, 'Library', 'Application Support', ad),
  );
  const ofisYaml = resolve(bosDegilse(ortam['OFIS_YAML']) ?? join(ev, ad, 'ofis.yaml'));
  const normalSoket = join(veri, 'host.sock');
  let soketDizini = veri;
  let hostSock = normalSoket;
  if (Buffer.byteLength(normalSoket) >= SOKET_YOLU_SINIRI) {
    const uid = secenekler.uid ?? process.getuid?.() ?? 0;
    soketDizini = join(secenekler.geciciDizin ?? '/tmp', `meanval-ofis-${uid}`);
    // Farklı veri dizinleri (üretim/geliştirme) aynı yedek soketi paylaşmasın.
    const ozet = createHash('sha256').update(veri).digest('hex').slice(0, 16);
    hostSock = join(soketDizini, `${ozet}.sock`);
    if (Buffer.byteLength(hostSock) >= SOKET_YOLU_SINIRI) {
      throw new Error(`Yedek soket yolu da çok uzun: ${hostSock}`);
    }
  }
  return {
    gelistirme: secenekler.gelistirme === true,
    veri,
    ofisYaml,
    ofisDb: join(veri, 'ofis.db'),
    kisiselDb: join(veri, 'kisisel.db'),
    hostSock,
    soketDizini,
    hostPid: join(veri, 'host.pid'),
    // Eski metin biçimli `host.lock` ile karışmasın diye yeni ad.
    hostLock: join(veri, 'host.kilit'),
    hostToken: join(veri, 'host.token'),
    runtime: join(veri, 'runtime.json'),
    loglar: join(veri, 'loglar'),
    gitKanca: join(veri, 'git-kanca'),
  };
}

/**
 * Gömülü terminal eklerinin kökü: veri dizininin kardeşi (`<veri>-ekler`), içinde değil. Kalkan veri dizinini ve
 * `gorev/`'i korur, terminal ekleri her komuta açıktır; aynı birimde olduğundan `ekler/gelen`'den sabit bağ kurulabilir.
 */
export function terminalEkKoku(veri: string): string {
  return `${veri}-ekler`;
}

/** Bir terminalin ek dizini: `<veri>-ekler/<termId>`. */
export function terminalEkDizini(veri: string, termId: string): string {
  return join(terminalEkKoku(veri), termId);
}

/** Görev eklerinin kökü: terminal ek kökünün `gorev/` ad alanı (termId'ler UUID, çakışmaz); terminal kalkanı reddeder. */
export function gorevEkKoku(veri: string): string {
  return join(terminalEkKoku(veri), 'gorev');
}

/** Bir görevin ek dizini: `<veri>-ekler/gorev/<gorevId>`. */
export function gorevEkDizini(veri: string, gorevId: string): string {
  return join(gorevEkKoku(veri), gorevId);
}

function bosDegilse(deger: string | undefined): string | undefined {
  return deger !== undefined && deger.length > 0 ? deger : undefined;
}

/**
 * Dizini 0700 ile oluşturur; varsa sembolik bağ olmadığını, dizin olduğunu ve sahibinin
 * bu kullanıcı olduğunu doğrular, izni bağ izlemeyen tanıtıcı üzerinden 0700 yapar.
 */
export async function ozelDizinHazirla(dizin: string): Promise<void> {
  await mkdir(dizin, { recursive: true, mode: 0o700 });
  const once = await lstat(dizin);
  if (once.isSymbolicLink()) throw new Error(`Dizin sembolik bağ: ${dizin}`);
  if (!once.isDirectory()) throw new Error(`Dizin değil: ${dizin}`);
  const uid = process.getuid?.();
  if (uid !== undefined && once.uid !== uid) throw new Error(`Dizin başka kullanıcıya ait: ${dizin}`);
  const tutamac = await open(dizin, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const bilgi = await tutamac.stat();
    // lstat ile açılan aynı dizin mi (arada yer değiştirme yok)?
    if (bilgi.ino !== once.ino || bilgi.dev !== once.dev) throw new Error(`Dizin değişti: ${dizin}`);
    if ((bilgi.mode & 0o777) !== 0o700) await tutamac.chmod(0o700);
    const sonra = await tutamac.stat();
    if ((sonra.mode & 0o777) !== 0o700) throw new Error(`Dizin modu 0700 yapılamadı: ${dizin}`);
  } finally {
    await tutamac.close();
  }
}

/**
 * Terminalin yazabildiği dizin için kendini onaran hazırlık: yerine bağ ya da dosya konduysa bağ izlenmeden kaldırılır,
 * erişimi kapatılmış (ör. `chmod 000`) kendi dizini 0700 yapılır; sonra `ozelDizinHazirla` (başka sahip açık hata).
 */
export async function bagsizDizinHazirla(dizin: string): Promise<void> {
  const bilgi = await lstat(dizin).catch(() => undefined);
  if (bilgi !== undefined && !bilgi.isDirectory()) await unlink(dizin);
  else if (bilgi !== undefined && bilgi.uid === process.getuid?.() && (bilgi.mode & 0o700) !== 0o700) await chmod(dizin, 0o700);
  await ozelDizinHazirla(dizin);
}

/** Yol yok ya da gerçek dizin (bağ değil) mi; altındaki yol bağ izlenmeden silinebilir. */
export function bagsizDizinMi(dizin: string): boolean {
  try {
    const bilgi = lstatSync(dizin, { throwIfNoEntry: false });
    return bilgi === undefined || bilgi.isDirectory();
  } catch {
    return false;
  }
}

export async function dizinleriOlustur(yollar: OfisYollari): Promise<void> {
  for (const dizin of new Set([yollar.veri, yollar.soketDizini, yollar.loglar])) {
    await ozelDizinHazirla(dizin);
  }
}

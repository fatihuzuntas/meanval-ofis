// main'in host'a ulaşmak için gereken yolları. Mantık packages/host/src/yollar.ts ile
// birebir aynıdır (eşlik testi: test/yollar.test.ts). main host paketini içe aktarmaz:
// host barrel'ı node:sqlite ve iş mantığını taşır, ince main bunu yüklememeli.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** macOS `sun_path` 104 bayt; NUL dahil yol en çok 103 bayt. */
export const SOKET_YOLU_SINIRI = 104;

export interface IstemciYolSecenekleri {
  gelistirme?: boolean;
  ev?: string;
  ortam?: NodeJS.ProcessEnv;
  uid?: number;
  geciciDizin?: string;
  veri?: string;
}

export interface IstemciYollari {
  veri: string;
  hostSock: string;
  soketDizini: string;
  hostToken: string;
  runtime: string;
  loglar: string;
  hostLog: string;
}

function bosDegilse(deger: string | undefined): string | undefined {
  return deger !== undefined && deger.length > 0 ? deger : undefined;
}

export function istemciYollari(sec: IstemciYolSecenekleri = {}): IstemciYollari {
  const ev = sec.ev ?? homedir();
  const ortam = sec.ortam ?? process.env;
  const ad = sec.gelistirme === true ? 'MeanvalOfis-gelistirme' : 'MeanvalOfis';
  const veri = resolve(
    bosDegilse(sec.veri) ?? bosDegilse(ortam['OFIS_VERI_DIZINI']) ?? join(ev, 'Library', 'Application Support', ad),
  );
  const normalSoket = join(veri, 'host.sock');
  let soketDizini = veri;
  let hostSock = normalSoket;
  if (Buffer.byteLength(normalSoket) >= SOKET_YOLU_SINIRI) {
    const uid = sec.uid ?? process.getuid?.() ?? 0;
    soketDizini = join(sec.geciciDizin ?? '/tmp', `meanval-ofis-${uid}`);
    const ozet = createHash('sha256').update(veri).digest('hex').slice(0, 16);
    hostSock = join(soketDizini, `${ozet}.sock`);
    if (Buffer.byteLength(hostSock) >= SOKET_YOLU_SINIRI) throw new Error(`Yedek soket yolu da çok uzun: ${hostSock}`);
  }
  const loglar = join(veri, 'loglar');
  return {
    veri,
    hostSock,
    soketDizini,
    hostToken: join(veri, 'host.token'),
    runtime: join(veri, 'runtime.json'),
    loglar,
    hostLog: join(loglar, 'host.log'),
  };
}

/** Dizini 0700 hazırlar; sembolik bağ, dizin olmayan ya da başkasına ait yolu reddeder. */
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
    if (bilgi.ino !== once.ino || bilgi.dev !== once.dev) throw new Error(`Dizin değişti: ${dizin}`);
    if ((bilgi.mode & 0o777) !== 0o700) await tutamac.chmod(0o700);
    const sonra = await tutamac.stat();
    if ((sonra.mode & 0o777) !== 0o700) throw new Error(`Dizin modu 0700 yapılamadı: ${dizin}`);
  } finally {
    await tutamac.close();
  }
}

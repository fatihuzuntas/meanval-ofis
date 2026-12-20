// Telegram kilidi işletim sistemi tarafından süreç ölünce bırakılır.
import { constants } from 'node:fs';
import { lstat, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BaskaHostCanliHatasi, surecBaslangici, surecKilidiAl, type SurecKilidi } from '../tekOrnek.js';

export const KILIT_DOSYASI = 'telegram-gelen.lock';
const SQLITE_BASLIGI = 'SQLite format 3\u0000';

export class TelegramDinleyiciKilitHatasi extends Error {
  constructor(readonly kilitYolu: string) {
    super(`Aynı veri dizininde başka bir Telegram dinleyicisi zaten çalışıyor: ${kilitYolu}`);
    this.name = 'TelegramDinleyiciKilitHatasi';
  }
}

export interface AlinanKilit {
  yol: string;
  kilit: SurecKilidi;
}

function hataKodu(hata: unknown): string | undefined {
  return hata instanceof Error ? (hata as NodeJS.ErrnoException).code : undefined;
}

async function eskiSahipCanliMi(metin: string): Promise<boolean> {
  const [pidMetni, baslangic] = metin.split('\n');
  const pid = Number(pidMetni);
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
  } catch (hata) {
    if (hataKodu(hata) === 'ESRCH') return false;
    return true;
  }
  const mevcut = await surecBaslangici(pid);
  return !baslangic || mevcut === null || mevcut === baslangic;
}

/** Yalnız eski, sahibi kalmamış metin kilidi geçiş kilidi altında kaldırılır. */
async function eskiBicimiTemizle(yol: string): Promise<void> {
  const dosya = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((hata: unknown) => {
    if (hataKodu(hata) === 'ENOENT') return null;
    throw hata;
  });
  if (!dosya) return;
  let bilgi;
  let metin: string;
  try {
    bilgi = await dosya.stat();
    const uid = process.getuid?.();
    if (!bilgi.isFile() || (uid !== undefined && bilgi.uid !== uid)) throw new Error('Telegram kilit yolu geçersiz');
    const tampon = Buffer.alloc(512);
    const { bytesRead } = await dosya.read(tampon, 0, tampon.length, 0);
    metin = tampon.subarray(0, bytesRead).toString('latin1');
  } finally {
    await dosya.close();
  }
  if (metin.length === 0 || metin.startsWith(SQLITE_BASLIGI)) return;
  if (await eskiSahipCanliMi(metin)) throw new TelegramDinleyiciKilitHatasi(yol);
  const guncel = await lstat(yol).catch((hata: unknown) => {
    if (hataKodu(hata) === 'ENOENT') return null;
    throw hata;
  });
  if (!guncel) return;
  if (bilgi.dev !== guncel.dev || bilgi.ino !== guncel.ino) throw new TelegramDinleyiciKilitHatasi(yol);
  await unlink(yol);
}

function osKilidiAl(yol: string, asilYol: string): SurecKilidi {
  try {
    return surecKilidiAl(yol);
  } catch (hata) {
    if (hata instanceof BaskaHostCanliHatasi) throw new TelegramDinleyiciKilitHatasi(asilYol);
    throw hata;
  }
}

export async function kilitAl(veriDizini: string): Promise<AlinanKilit> {
  const yol = resolve(join(veriDizini, KILIT_DOSYASI));
  // Geçiş bekçisi, aynı süreçte ana kilit dosyasının açılıp fcntl kilidini düşürmesini de önler.
  const gecis = osKilidiAl(`${yol}.gecis`, yol);
  try {
    // İlk deneme eski biçimle karşılaşmadıkça kilit dosyasını ayrıca açmaz.
    let kilit: SurecKilidi;
    try {
      kilit = osKilidiAl(yol, yol);
    } catch (hata) {
      if (!(hata instanceof Error) || !('errcode' in hata) || hata.errcode !== 26) throw hata; // SQLITE_NOTADB
      await eskiBicimiTemizle(yol);
      kilit = osKilidiAl(yol, yol);
    }
    return { yol, kilit: { birak() {
      try {
        kilit.birak();
      } finally {
        gecis.birak();
      }
    } } };
  } catch (hata) {
    gecis.birak();
    throw hata;
  }
}

export async function kilitBirak(alinan: AlinanKilit): Promise<void> {
  alinan.kilit.birak();
}

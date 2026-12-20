import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export const PROJE_TALIMAT_SINIRI_BAYT = 24 * 1024;

/** Yalnız normal dosyanın sınırlı başını okur ve kesik UTF-8 karakterini atar. */
export async function basiniOku(yol: string, sinir = PROJE_TALIMAT_SINIRI_BAYT): Promise<string | undefined> {
  try {
    const dosya = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const bilgi = await dosya.stat();
      if (!bilgi.isFile()) return undefined;
      const tampon = Buffer.alloc(Math.min(sinir, bilgi.size));
      const { bytesRead } = await dosya.read(tampon, 0, tampon.length, 0);
      return new TextDecoder().decode(tampon.subarray(0, bytesRead), { stream: true });
    } finally {
      await dosya.close();
    }
  } catch {
    return undefined;
  }
}

import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { VekilHatasi } from './hostVekili.js';

const calistir = promisify(execFile);

async function dogrulanmisYol(veri: string, yol: string): Promise<string | null> {
  const kok = join(veri, 'hesaplar', 'komutlar');
  const altYol = relative(kok, yol);
  if (!isAbsolute(yol) || extname(yol) !== '.command'
    || altYol === '' || altYol === '..' || altYol.startsWith(`..${sep}`) || isAbsolute(altYol)) return null;

  const [gercekVeri, gercekDosya, bilgi] = await Promise.all([realpath(veri), realpath(yol), lstat(yol)]);
  return gercekDosya === join(gercekVeri, 'hesaplar', 'komutlar', altYol) && bilgi.isFile() ? gercekDosya : null;
}

export async function hesapKomutunuAc(veri: string, yol: string, modRev: number): Promise<void> {
  const komut = await dogrulanmisYol(veri, yol).catch(() => null);
  if (komut === null) {
    throw new VekilHatasi('hesap_komut_yolu', 'Hesap kaydı oluştu ancak Terminal komut dosyasının yolu doğrulanamadı.', modRev);
  }
  try {
    await calistir('/usr/bin/open', ['-a', '/System/Applications/Utilities/Terminal.app', komut]);
  } catch {
    throw new VekilHatasi('terminal_acilamadi', 'Hesap kaydı oluştu ancak Terminal açılamadı.', modRev);
  }
}

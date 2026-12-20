import { lstat } from 'node:fs/promises';
import { istanbulGunu } from '../finans/tarih.js';

const KONTROL_MS = 60_000;

/** Son başarılı gün, atomik olarak yayımlanan yedek dosyasının tarihinden okunur. */
export function kasaYedegiKur(sec: {
  hedef: string;
  backup: (hedef: string) => Promise<void>;
  hata: () => void;
  kapat: () => void;
}) {
  let suren: Promise<void> | undefined;
  let kapali = false;

  async function yedekle(): Promise<void> {
    const bilgi = await lstat(sec.hedef).catch((hata: unknown) => {
      if (hata instanceof Error && 'code' in hata && hata.code === 'ENOENT') return undefined;
      throw hata;
    });
    if (kapali || (bilgi?.isFile() && istanbulGunu(bilgi.mtimeMs) === istanbulGunu(Date.now()))) return;
    await sec.backup(sec.hedef);
  }

  const zamanlayici = setInterval(() => {
    suren ??= yedekle().catch(sec.hata).finally(() => { suren = undefined; });
  }, KONTROL_MS).unref();

  return () => {
    kapali = true;
    clearInterval(zamanlayici);
    if (suren === undefined) sec.kapat();
    else void suren.then(sec.kapat, sec.kapat);
  };
}

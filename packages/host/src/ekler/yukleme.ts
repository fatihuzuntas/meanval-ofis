import { createHash } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, ftruncateSync,
  openSync, readSync, rmSync, writeSync,
} from 'node:fs';
import { EK_DOSYA_BAYT, EK_PARCA_BAYT, type EkYukleParams, type EkYukleSonucu } from '@ofis/contracts';
import { KOKLAMA_BAYTI, mimeKokla } from '../artifacts/mime.js';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { EkDeposu, EkSatiri } from './depo.js';

const PNG_IMZASI = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function gorseliTani(veri: Buffer): { sha: string; uzanti: string } | null {
  const mime = mimeKokla(veri.subarray(0, KOKLAMA_BAYTI));
  if (mime?.kind !== 'image') return null;
  if (mime.uzanti === 'png' && !veri.subarray(0, PNG_IMZASI.length).equals(PNG_IMZASI)) return null;
  return { sha: createHash('sha256').update(veri).digest('hex'), uzanti: mime.uzanti };
}

function oku(tutamac: number, boyut: number, konum: number): Buffer {
  const veri = Buffer.alloc(boyut);
  let okunan = 0;
  while (okunan < boyut) {
    const adet = readSync(tutamac, veri, okunan, boyut - okunan, konum + okunan);
    if (adet === 0) throw new IpcHatasi('ek_gecersiz', 'Ek dosyası eksik');
    okunan += adet;
  }
  return veri;
}

function dogrula(p: EkYukleParams, kayit: EkSatiri | undefined, parca: Buffer): boolean {
  if (kayit?.task_id) throw new IpcHatasi('ek_kullanildi', 'Ek bir göreve bağlanmış');
  const sonraki = kayit?.next_chunk ?? 0;
  if ((kayit !== undefined && kayit.chunk_count !== p.toplam) || p.sira > sonraki || p.sira < sonraki - 1) {
    throw new IpcHatasi('ek_sirasi', 'Yükleme parçasının sırası geçersiz');
  }
  const tekrar = p.sira < sonraki;
  if (!tekrar && (kayit?.bytes ?? 0) + parca.length + p.toplam - p.sira - 1 > EK_DOSYA_BAYT) {
    throw new IpcHatasi('ek_boyutu', 'Görsel en çok 8 MiB olabilir');
  }
  return tekrar;
}

export function yuklemeParcasiYaz(
  db: Db, depo: EkDeposu, yol: string, p: EkYukleParams, simdi: number,
): EkYukleSonucu {
  const parca = Buffer.from(p.b64, 'base64');
  if (parca.length === 0 || parca.length > EK_PARCA_BAYT || parca.toString('base64') !== p.b64) {
    throw new IpcHatasi('ek_boyutu', 'Parça geçerli base64 ve en çok 512 KiB olmalı');
  }
  const tamamlandi = p.sira + 1 === p.toplam;
  const gecerli = db.tx(() => {
    const kayit = depo.ek(p.ekId);
    const tekrar = dogrula(p, kayit, parca);
    const onceki = kayit?.bytes ?? 0;
    const secenek = kayit === undefined ? constants.O_CREAT : 0;
    const tutamac = openSync(yol, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK | secenek, 0o600);
    try {
      const bilgi = fstatSync(tutamac);
      if (!bilgi.isFile() || (!tekrar && bilgi.nlink !== 1) || bilgi.size < onceki
        || (process.getuid !== undefined && bilgi.uid !== process.getuid())) {
        throw new IpcHatasi('ek_gecersiz', 'Ek dosyası geçersiz');
      }
      if (tekrar && kayit !== undefined) {
        if (parca.length !== kayit.last_chunk_bytes || !oku(tutamac, parca.length, onceki - parca.length).equals(parca)) {
          throw new IpcHatasi('ek_sirasi', 'Yenilenen parça öncekiyle eşleşmiyor');
        }
        return true;
      }
      fchmodSync(tutamac, 0o600);
      // Kesinti sonrası SQLite'ın kaydettiği son konumdan sürdür.
      ftruncateSync(tutamac, onceki);
      let yazilan = 0;
      while (yazilan < parca.length) {
        const adet = writeSync(tutamac, parca, yazilan, parca.length - yazilan, onceki + yazilan);
        if (adet === 0) throw new Error('Ek parçası yazılamadı');
        yazilan += adet;
      }
      const boyut = onceki + parca.length;
      const gorsel = tamamlandi ? gorseliTani(oku(tutamac, boyut, 0)) : null;
      if (tamamlandi && gorsel === null) {
        depo.geleniSil(p.ekId);
        return false;
      }
      fsyncSync(tutamac);
      depo.parcayiKaydet(p.ekId, p.sira, p.toplam, boyut, parca.length, gorsel, simdi);
      return true;
    } finally {
      closeSync(tutamac);
    }
  });
  if (!gecerli) {
    rmSync(yol, { force: true });
    throw new IpcHatasi('ek_bicimi', 'Ek PNG, JPEG, WebP veya GIF olmalı');
  }
  return { ekId: p.ekId, sonrakiSira: p.sira + 1, tamamlandi };
}

// Onaylanmış ofis.yaml anlık görüntüsü için kalıcı depo sözleşmesi (0600, atomik).
import { Buffer } from 'node:buffer';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { OnayAnahtariAl } from './onayAnahtari.js';

export const ONAYLI_YAPILANDIRMA_DOSYASI = 'onayli-yapilandirma.json';

export type OnayliKayit = {
  ozet: string;
  icerik: string;
  reddedilenOzet?: string;
};

export interface OnayliDepo {
  oku(): OnayliKayit | null;
  yaz(kayit: OnayliKayit): void;
}

export class OnayliDepoHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'OnayliDepoHatasi';
  }
}

function kayitDogrula(ham: unknown): OnayliKayit | null {
  if (typeof ham !== 'object' || ham === null || Array.isArray(ham)) return null;
  const nesne = ham as Record<string, unknown>;
  if (typeof nesne.ozet !== 'string' || nesne.ozet.length === 0) return null;
  if (typeof nesne.icerik !== 'string') return null;
  if (nesne.reddedilenOzet !== undefined && typeof nesne.reddedilenOzet !== 'string') return null;
  const sonuc: OnayliKayit = { ozet: nesne.ozet, icerik: nesne.icerik };
  if (typeof nesne.reddedilenOzet === 'string' && nesne.reddedilenOzet.length > 0) {
    sonuc.reddedilenOzet = nesne.reddedilenOzet;
  }
  return sonuc;
}

/**
 * Veri dizininde `onayli-yapilandirma.json` dosyasını 0600 izinle atomik okuyup yazar.
 */
export class DosyaOnayliDepo implements OnayliDepo {
  readonly dosyaYolu: string;

  constructor(dosyaYolu: string, private readonly anahtarAl: OnayAnahtariAl) {
    this.dosyaYolu = resolve(dosyaYolu);
  }

  private imza(kayit: OnayliKayit, olustur = false): Buffer {
    const anahtar = this.anahtarAl(olustur);
    if (anahtar?.byteLength !== 32) throw new OnayliDepoHatasi('Onay kaydı anahtarı kullanılamıyor');
    const veri = JSON.stringify([this.dosyaYolu, kayit.ozet, kayit.icerik, kayit.reddedilenOzet ?? null]);
    return createHmac('sha256', anahtar).update('ofis-yapilandirma-v1\0').update(veri).digest();
  }

  oku(): OnayliKayit | null {
    let metin: string;
    try {
      metin = readFileSync(this.dosyaYolu, 'utf8');
    } catch (hata) {
      if (typeof hata === 'object' && hata !== null && 'code' in hata && hata.code === 'ENOENT') return null;
      throw new OnayliDepoHatasi('Kalıcı onay kaydı okunamadı');
    }
    const gecersiz = new OnayliDepoHatasi('Kalıcı onay kaydı doğrulanamadı');
    let ham: unknown;
    try { ham = JSON.parse(metin); } catch { throw gecersiz; }
    const kayit = kayitDogrula(ham);
    if (!kayit || typeof ham !== 'object' || ham === null || !('mac' in ham) ||
        typeof ham.mac !== 'string' || !/^[0-9a-f]{64}$/.test(ham.mac) ||
        !timingSafeEqual(this.imza(kayit), Buffer.from(ham.mac, 'hex'))) throw gecersiz;
    return kayit;
  }

  yaz(kayit: OnayliKayit): void {
    const metin = JSON.stringify({ ...kayit, mac: this.imza(kayit, true).toString('hex') }, null, 2);
    const dizin = dirname(this.dosyaYolu);
    mkdirSync(dizin, { recursive: true, mode: 0o700 });
    const ad = basename(this.dosyaYolu);
    const geciciYol = join(dizin, `.${ad}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);

    let fd: number | null = null;
    try {
      fd = openSync(geciciYol, 'wx', 0o600);
      fchmodSync(fd, 0o600);
      writeFileSync(fd, metin, 'utf8');
      fsyncSync(fd);
      closeSync(fd);
      fd = null;
      renameSync(geciciYol, this.dosyaYolu);
    } catch (hata) {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Kapatma hatası asıl hatayı gölgelemesin.
        }
      }
      try {
        unlinkSync(geciciYol);
      } catch {
        // Geçici dosya temizliği en iyi çaba.
      }
      throw hata;
    }
  }
}

/**
 * Testler ve geçici oturumlar için bellek içi OnayliDepo gerçeklemesi.
 */
export class BellekOnayliDepo implements OnayliDepo {
  private kayit: OnayliKayit | null;

  constructor(baslangic: OnayliKayit | null = null) {
    this.kayit = baslangic ? { ...baslangic } : null;
  }

  oku(): OnayliKayit | null {
    return this.kayit ? { ...this.kayit } : null;
  }

  yaz(kayit: OnayliKayit): void {
    this.kayit = { ...kayit };
  }
}

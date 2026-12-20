// Kasa anahtarı için Keychain ve test sağlayıcıları. Alt süreç çıktısı loglanmaz.
import { Buffer } from 'node:buffer';
import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import type { YolSecenekleri } from '../yollar.js';

export interface AnahtarSaglayici {
  oku(): Buffer | null;
  yaz(anahtar: Buffer): void;
}

type SecuritySpawn = (
  dosya: string,
  argv: readonly string[],
  secenekler: SpawnSyncOptionsWithStringEncoding,
) => { status: number | null; stdout: string; error?: Error };

type KeychainSecenekleri = Pick<YolSecenekleri, 'gelistirme'> & {
  testServisi?: string;
  spawn?: SecuritySpawn;
};

const SECURITY = '/usr/bin/security';
const HESAP = 'ofis';
const OGE_YOK = 44; // errSecItemNotFound (-25300) çıkış durumuna kırpılır.

export class KeychainAnahtarSaglayici implements AnahtarSaglayici {
  readonly #servis: string;
  readonly #spawn: SecuritySpawn;

  constructor({ gelistirme, testServisi, spawn = spawnSync }: KeychainSecenekleri = {}) {
    if (testServisi !== undefined && !/^ofis\.dev\.test\.[a-zA-Z0-9._-]{1,100}$/.test(testServisi)) {
      throw new Error('Geçersiz Keychain test servisi');
    }
    this.#servis = testServisi ?? (gelistirme ? 'ofis.dev.kasa' : 'ofis.kasa');
    this.#spawn = spawn;
  }

  oku(): Buffer | null {
    const sonuc = this.#calistir(['find-generic-password', '-s', this.#servis, '-a', HESAP, '-w']);
    if (sonuc.status === OGE_YOK) return null;
    if (sonuc.status !== 0) throw new Error('Kasa anahtarı Keychain’den okunamadı');

    const deger = sonuc.stdout.trim();
    const anahtar = Buffer.from(deger, 'base64url');
    if (anahtar.length !== 32 || anahtar.toString('base64url') !== deger) {
      anahtar.fill(0);
      throw new Error('Keychain kasa anahtarı geçersiz');
    }
    return anahtar;
  }

  yaz(anahtar: Buffer): void {
    if (anahtar.length !== 32) throw new Error('Kasa anahtarı 32 bayt olmalı');
    const deger = anahtar.toString('base64url');
    const komut = `add-generic-password -U -s ${this.#servis} -a ${HESAP} -w ${deger}\n`;
    const sonuc = this.#calistir(['-i'], komut);
    if (sonuc.status !== 0) throw new Error('Kasa anahtarı Keychain’e yazılamadı');

    // Yazım tamamlanmadan kasa dosyası oluşturulmasın.
    const kayitli = this.oku();
    const dogrulandi = kayitli?.equals(anahtar);
    kayitli?.fill(0);
    if (!dogrulandi) throw new Error('Keychain kasa anahtarı doğrulanamadı');
  }

  #calistir(argv: readonly string[], input?: string): ReturnType<SecuritySpawn> {
    let sonuc: ReturnType<SecuritySpawn>;
    try {
      sonuc = this.#spawn(SECURITY, argv, {
        input, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 16_384,
      });
    } catch {
      throw new Error('Keychain komutu çalıştırılamadı');
    }
    if (sonuc.error || sonuc.status === null) throw new Error('Keychain komutu çalıştırılamadı');
    return sonuc;
  }
}

export class BellekAnahtarSaglayici implements AnahtarSaglayici {
  #anahtar: Buffer | null;

  constructor(anahtar: Buffer | null = null) {
    this.#anahtar = anahtar && Buffer.from(anahtar);
  }

  oku(): Buffer | null {
    return this.#anahtar && Buffer.from(this.#anahtar);
  }

  yaz(anahtar: Buffer): void {
    if (anahtar.length !== 32) throw new Error('Kasa anahtarı 32 bayt olmalı');
    this.#anahtar?.fill(0);
    this.#anahtar = Buffer.from(anahtar);
  }
}

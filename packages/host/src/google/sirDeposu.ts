// Google sırları Keychain'de (v4 §27.3): yenileme jetonu `ofis.google.takvim.<opak-id>`,
// istemci bilgileri `ofis.google.istemci`. Geliştirmede `ofis.dev.*` ad alanı.
// Yazım `security -i` ile stdin'den: değer base64url olduğundan kaçış gerekmez ve argv'ye girmez.
// Alt süreç çıktısı loglanmaz. Erişim jetonu buraya hiç gelmez (yalnız bellekte).
import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { keychainServisAdi } from '../baslat/keychain.js';

export interface GoogleSirDeposu {
  jetonOku(baglantiId: string): string | null;
  jetonYaz(baglantiId: string, jeton: string): void;
  jetonSil(baglantiId: string): void;
  istemciSirri(): string | null;
}

export type SecuritySpawn = (
  dosya: string,
  argv: readonly string[],
  secenekler: SpawnSyncOptionsWithStringEncoding,
) => { status: number | null; stdout: string; error?: Error };

const SECURITY = '/usr/bin/security';
const HESAP = 'ofis';
const OGE_YOK = 44;
const KIMLIK = /^[0-9a-f-]{36}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;

export class GoogleSirHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'GoogleSirHatasi';
  }
}

export class KeychainGoogleSirDeposu implements GoogleSirDeposu {
  readonly #gelistirme: boolean;
  readonly #spawn: SecuritySpawn;

  constructor({ gelistirme, spawn = spawnSync }: { gelistirme: boolean; spawn?: SecuritySpawn }) {
    this.#gelistirme = gelistirme;
    this.#spawn = spawn;
  }

  jetonOku(baglantiId: string): string | null {
    const ham = this.#oku(this.#jetonServisi(baglantiId));
    if (ham === null) return null;
    if (!B64URL.test(ham)) throw new GoogleSirHatasi('Keychain Google jetonu geçersiz');
    return Buffer.from(ham, 'base64url').toString('utf8');
  }

  jetonYaz(baglantiId: string, jeton: string): void {
    if (jeton.length === 0 || jeton.length > 4096) throw new GoogleSirHatasi('Google jetonu geçersiz');
    const servis = this.#jetonServisi(baglantiId);
    const deger = Buffer.from(jeton, 'utf8').toString('base64url');
    const sonuc = this.#calistir(['-i'], `add-generic-password -U -s ${servis} -a ${HESAP} -w ${deger}\n`);
    if (sonuc.status !== 0) throw new GoogleSirHatasi('Google jetonu Keychain’e yazılamadı');
    if (this.jetonOku(baglantiId) !== jeton) throw new GoogleSirHatasi('Google jetonu doğrulanamadı');
  }

  jetonSil(baglantiId: string): void {
    const sonuc = this.#calistir(['delete-generic-password', '-s', this.#jetonServisi(baglantiId), '-a', HESAP]);
    if (sonuc.status !== 0 && sonuc.status !== OGE_YOK) throw new GoogleSirHatasi('Google jetonu Keychain’den silinemedi');
  }

  istemciSirri(): string | null {
    return this.#oku(this.#servis('ofis.google.istemci'));
  }

  #jetonServisi(baglantiId: string): string {
    if (!KIMLIK.test(baglantiId)) throw new GoogleSirHatasi('Geçersiz bağlantı kimliği');
    return this.#servis(`ofis.google.takvim.${baglantiId}`);
  }

  #servis(ad: string): string {
    const servis = keychainServisAdi(ad, this.#gelistirme);
    if (servis === null) throw new GoogleSirHatasi('Geçersiz Keychain adı');
    return servis;
  }

  #oku(servis: string): string | null {
    const sonuc = this.#calistir(['find-generic-password', '-s', servis, '-a', HESAP, '-w']);
    if (sonuc.status === OGE_YOK) return null;
    if (sonuc.status !== 0) throw new GoogleSirHatasi('Google sırrı Keychain’den okunamadı');
    const deger = sonuc.stdout.trim();
    return deger.length > 0 ? deger : null;
  }

  #calistir(argv: readonly string[], input?: string): ReturnType<SecuritySpawn> {
    let sonuc: ReturnType<SecuritySpawn>;
    try {
      sonuc = this.#spawn(SECURITY, argv, {
        input, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 16_384,
      });
    } catch {
      throw new GoogleSirHatasi('Keychain komutu çalıştırılamadı');
    }
    if (sonuc.error || sonuc.status === null) throw new GoogleSirHatasi('Keychain komutu çalıştırılamadı');
    return sonuc;
  }
}

/** Test ve geliştirme için bellek deposu. */
export class BellekGoogleSirDeposu implements GoogleSirDeposu {
  readonly jetonlar = new Map<string, string>();
  readonly #istemci: string | null;
  constructor(istemci: string | null = null) { this.#istemci = istemci; }
  jetonOku(id: string): string | null { return this.jetonlar.get(id) ?? null; }
  jetonYaz(id: string, jeton: string): void { this.jetonlar.set(id, jeton); }
  jetonSil(id: string): void { this.jetonlar.delete(id); }
  istemciSirri(): string | null { return this.#istemci; }
}

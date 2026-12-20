// Bağlantılar ekranının Keychain sır yazıcısı. Yalnız allowlist'teki `ofis.telegram.*` ve
// `ofis.coolify.*` ve `ofis.google.istemci` öğelerine yazar; sağlayıcı OAuth öğelerine erişim yoktur. Yazım `security -i`
// ile stdin'den yapılır, değer argv'ye girmez; satır ayrıştırıcısına karşı değer katı desenle
// sınırlanır. Alt süreç çıktısı ve değer loglanmaz, hata mesajına girmez.
import { spawnSync } from 'node:child_process';
import type { BaglantiSirHedefi, OfisYaml } from '@ofis/contracts';
import { keychainServisAdi } from '../baslat/keychain.js';
import type { SecuritySpawn } from '../google/sirDeposu.js';

export type { SecuritySpawn };

export interface SirYazici {
  yaz(ad: string, deger: string): void;
  sil(ad: string): void;
}

const SECURITY = '/usr/bin/security';
const HESAP = 'ofis';
const OGE_YOK = 44;
const TELEGRAM_ADI = /^ofis\.telegram\.[A-Za-z0-9._-]{1,80}$/;
const COOLIFY_ADI = /^ofis\.coolify\.[A-Za-z0-9][A-Za-z0-9._-]{0,63}(\.yazma)?$/;
// Meanval Cep Mac anahtarları (PKCS8 b64url; mobil-uygulama §15).
const MOBIL_ADI = /^ofis\.mobil\.mac\.(x25519|ed25519)$/;
// Boşluk, tırnak, ters bölü, kontrol karakteri ve satır sonu yok; '-' ile başlamaz.
// '_' bot token'ı için gerekli (security -i ayrıştırıcısında özel anlamı yok).
const DEGER = /^[A-Za-z0-9][A-Za-z0-9._:|~+/=_-]{0,511}$/;

export class SirYazmaHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'SirYazmaHatasi';
  }
}

/** Ad allowlist'i: yalnız Telegram, Coolify, Google istemcisi ve mobil Mac anahtarı öğeleri. */
export function sirAdiIzinliMi(ad: string): boolean {
  return ad === 'ofis.google.istemci' || TELEGRAM_ADI.test(ad) || COOLIFY_ADI.test(ad) || MOBIL_ADI.test(ad);
}

/** Değer `security -i` satırına güvenle girebilir mi. */
export function sirDegeriGecerliMi(deger: string): boolean {
  return DEGER.test(deger);
}

function telegramAdi(yamlAdi: string | undefined, varsayilan: string): string {
  if (yamlAdi === undefined) return varsayilan;
  if (!TELEGRAM_ADI.test(yamlAdi)) throw new SirYazmaHatasi('Telegram Keychain adı izinli değil');
  return yamlAdi;
}

/** Hedefin kanonik Keychain adı (geliştirme ad alanı uygulanmadan). */
export function sirAdi(hedef: BaglantiSirHedefi, veri: OfisYaml | null): string {
  switch (hedef.tur) {
    case 'google.istemci':
      return 'ofis.google.istemci';
    case 'telegram.bot':
      return telegramAdi(veri?.telegram?.sir, 'ofis.telegram.bot');
    case 'telegram.sohbet':
      return telegramAdi(veri?.telegram?.sohbetSir, 'ofis.telegram.sohbet');
    case 'telegram.pin':
      return 'ofis.telegram.pin';
    case 'coolify': {
      // Kanonik adlar: ortamlar/coolify/paneller.ts (okuma) ve yazma.ts (yazma). `x.yazma` panelinin
      // okuma adı `x` panelinin yazma adıyla çakışır: reddedilir (şema da reddeder).
      if (hedef.panelId.endsWith('.yazma')) throw new SirYazmaHatasi('Coolify Keychain adı izinli değil');
      const ad = hedef.anahtar === 'yazma' ? `ofis.coolify.${hedef.panelId}.yazma` : `ofis.coolify.${hedef.panelId}`;
      if (!COOLIFY_ADI.test(ad)) throw new SirYazmaHatasi('Coolify Keychain adı izinli değil');
      return ad;
    }
  }
}

export class KeychainSirYazici implements SirYazici {
  readonly #gelistirme: boolean;
  readonly #spawn: SecuritySpawn;

  constructor({ gelistirme, spawn = spawnSync }: { gelistirme: boolean; spawn?: SecuritySpawn }) {
    this.#gelistirme = gelistirme;
    this.#spawn = spawn;
  }

  yaz(ad: string, deger: string): void {
    const servis = this.#servis(ad);
    if (!DEGER.test(deger)) throw new SirYazmaHatasi('Sır biçimi geçersiz');
    const satir = `add-generic-password -U -s ${servis} -a ${HESAP} -w ${deger}\n`;
    const sonuc = this.#calistir(['-i'], satir);
    if (sonuc.status !== 0) throw new SirYazmaHatasi('Sır Keychain’e yazılamadı');
    if (this.#oku(servis) !== deger) throw new SirYazmaHatasi('Sır Keychain’de doğrulanamadı');
  }

  sil(ad: string): void {
    const sonuc = this.#calistir(['delete-generic-password', '-s', this.#servis(ad), '-a', HESAP]);
    if (sonuc.status !== 0 && sonuc.status !== OGE_YOK) throw new SirYazmaHatasi('Sır Keychain’den silinemedi');
  }

  #servis(ad: string): string {
    if (!sirAdiIzinliMi(ad)) throw new SirYazmaHatasi('Keychain adı izinli değil');
    const servis = keychainServisAdi(ad, this.#gelistirme);
    if (servis === null) throw new SirYazmaHatasi('Keychain adı izinli değil');
    return servis;
  }

  #oku(servis: string): string | null {
    const sonuc = this.#calistir(['find-generic-password', '-s', servis, '-a', HESAP, '-w']);
    if (sonuc.status !== 0) return null;
    const deger = sonuc.stdout.trim();
    return deger.length > 0 ? deger : null;
  }

  #calistir(argv: readonly string[], input?: string): ReturnType<SecuritySpawn> {
    let sonuc: ReturnType<SecuritySpawn>;
    try {
      sonuc = this.#spawn(SECURITY, argv, {
        ...(input !== undefined ? { input } : {}),
        encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 16_384,
      });
    } catch {
      throw new SirYazmaHatasi('Keychain komutu çalıştırılamadı');
    }
    if (sonuc.error || sonuc.status === null) throw new SirYazmaHatasi('Keychain komutu çalıştırılamadı');
    return sonuc;
  }
}

/** Test için bellek yazıcısı; aynı allowlist ve değer desenini uygular. */
export class BellekSirYazici implements SirYazici {
  readonly degerler = new Map<string, string>();

  yaz(ad: string, deger: string): void {
    if (!sirAdiIzinliMi(ad)) throw new SirYazmaHatasi('Keychain adı izinli değil');
    if (!DEGER.test(deger)) throw new SirYazmaHatasi('Sır biçimi geçersiz');
    this.degerler.set(ad, deger);
  }

  sil(ad: string): void {
    if (!sirAdiIzinliMi(ad)) throw new SirYazmaHatasi('Keychain adı izinli değil');
    this.degerler.delete(ad);
  }
}

// Uygulama kilidi (yerel arayüz kapısı): WebAuthn platform doğrulayıcısı, yoksa 4 haneli PIN (eski 4–8 haneliler geçerli) (PBKDF2).
import { altKripto, b64d, b64e, baytEsitMi, rastgeleBaytlar, utf8 } from '@ofis/mobil-protokol';
import type { CepDepo, KilitAyari } from './depo.js';

export const PIN_ITERASYON = 310_000;
export const PIN_YANLIS_SINIRI = 5;
export const PIN_BEKLEME_MS = 5 * 60_000;
export const KILIT_SURESI_MS = 6 * 60 * 60_000;
export const PIN_UZUNLUK = 4;
const PIN_DESENI = /^[0-9]{4}$/;

export function pinGecerliMi(pin: string): boolean {
  return PIN_DESENI.test(pin);
}

export async function pinOzetiHesapla(pin: string, tuz: Uint8Array, iterasyon = PIN_ITERASYON): Promise<string> {
  const anahtar = await altKripto().importKey('raw', utf8(pin), 'PBKDF2', false, ['deriveBits']);
  const bitler = await altKripto().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(tuz), iterations: iterasyon },
    anahtar,
    256,
  );
  return b64e(new Uint8Array(bitler));
}

/** Yeni PIN kurar (WebAuthn kaydı varsa onu değiştirir). */
export async function pinKur(depo: CepDepo, pin: string, iterasyon = PIN_ITERASYON): Promise<void> {
  if (!pinGecerliMi(pin)) throw new Error('PIN 4 haneli olmalı');
  const { sonAcilis } = await depo.kilitAl();
  const tuz = rastgeleBaytlar(16);
  const ozet = await pinOzetiHesapla(pin, tuz, iterasyon);
  await depo.kilitYaz({
    yontem: 'pin',
    pinTuz: b64e(tuz),
    pinOzet: ozet,
    iterasyon,
    pinUzunluk: pin.length,
    ...(sonAcilis === undefined ? {} : { sonAcilis }),
    yanlis: 0,
    beklemeBitis: null,
  });
}

export type PinSonucu =
  | { sonuc: 'acik' }
  | { sonuc: 'yanlis'; kalan: number }
  | { sonuc: 'bekle'; beklemeBitis: number };

/** PIN doğrular; 5 yanlışta 5 dk bekleme. Bekleme sırasında PIN denenmez. */
export async function pinDogrula(depo: CepDepo, pin: string, simdi: number): Promise<PinSonucu> {
  const k = await depo.kilitAl();
  if (k.yontem !== 'pin' || k.pinTuz === undefined || k.pinOzet === undefined) return { sonuc: 'acik' };
  if (k.beklemeBitis !== null && simdi < k.beklemeBitis) return { sonuc: 'bekle', beklemeBitis: k.beklemeBitis };
  const ozet = await pinOzetiHesapla(pin, b64d(k.pinTuz), k.iterasyon ?? PIN_ITERASYON);
  if (baytEsitMi(b64d(ozet), b64d(k.pinOzet))) {
    await depo.kilitYaz({ ...k, sonAcilis: simdi, yanlis: 0, beklemeBitis: null });
    return { sonuc: 'acik' };
  }
  const yanlis = (k.beklemeBitis !== null ? 0 : k.yanlis) + 1;
  if (yanlis >= PIN_YANLIS_SINIRI) {
    const beklemeBitis = simdi + PIN_BEKLEME_MS;
    await depo.kilitYaz({ ...k, yanlis: 0, beklemeBitis });
    return { sonuc: 'bekle', beklemeBitis };
  }
  await depo.kilitYaz({ ...k, yanlis, beklemeBitis: null });
  return { sonuc: 'yanlis', kalan: PIN_YANLIS_SINIRI - yanlis };
}

/** WebAuthn için kullanılan tarayıcı yüzeyi (testte sahte). */
export type WebAuthnOrtami = {
  platformVarMi(): Promise<boolean>;
  olustur(secenek: CredentialCreationOptions): Promise<{ rawId: ArrayBuffer } | null>;
  al(secenek: CredentialRequestOptions): Promise<unknown>;
  hostname: string;
};

/** Tarayıcı ortamı; PublicKeyCredential yoksa platform yok sayılır. */
export function tarayiciWebAuthn(): WebAuthnOrtami {
  return {
    async platformVarMi() {
      if (typeof PublicKeyCredential === 'undefined') return false;
      try {
        return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      } catch {
        return false;
      }
    },
    async olustur(s) {
      const k = await navigator.credentials.create(s);
      return k instanceof PublicKeyCredential ? { rawId: k.rawId } : null;
    },
    al: (s) => navigator.credentials.get(s),
    hostname: location.hostname,
  };
}

/** Platform doğrulayıcısıyla yerel kimlik kaydı (sunucu doğrulaması yok; yalnız kapı). */
export async function webauthnKur(depo: CepDepo, o: WebAuthnOrtami): Promise<boolean> {
  if (!(await o.platformVarMi())) return false;
  const kimlik = await o.olustur({
    publicKey: {
      rp: { name: 'Meanval', id: o.hostname },
      user: { id: rastgeleBaytlar(16), name: 'meanval-cep', displayName: 'Meanval' },
      challenge: rastgeleBaytlar(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -8 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60_000,
      attestation: 'none',
    },
  });
  if (kimlik === null) return false;
  const { sonAcilis } = await depo.kilitAl();
  await depo.kilitYaz({
    yontem: 'webauthn',
    kimlikId: b64e(new Uint8Array(kimlik.rawId)),
    ...(sonAcilis === undefined ? {} : { sonAcilis }),
    yanlis: 0,
    beklemeBitis: null,
  });
  return true;
}

export async function webauthnDogrula(depo: CepDepo, o: WebAuthnOrtami): Promise<boolean> {
  const k = await depo.kilitAl();
  if (k.yontem !== 'webauthn' || k.kimlikId === undefined) return true;
  try {
    const sonuc = await o.al({
      publicKey: {
        challenge: rastgeleBaytlar(32),
        rpId: o.hostname,
        allowCredentials: [{ type: 'public-key', id: b64d(k.kimlikId), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return sonuc !== null;
  } catch {
    return false;
  }
}

/** Kilit kurulu mu (yontem yok değilse). */
export function kilitKuruluMu(k: KilitAyari): boolean {
  return k.yontem !== 'yok';
}

/** Başarılı açılışı kaydeder (WebAuthn yolu; PIN yolunu pinDogrula yazar). */
export async function acilisYaz(depo: CepDepo, simdi: number): Promise<void> {
  await depo.kilitYaz({ ...(await depo.kilitAl()), sonAcilis: simdi });
}

/** Kilit kuruluysa ve son açılıştan 6 saat geçtiyse (ya da saat geri gittiyse) kilit gerekir. */
export function kilitGerekliMi(k: KilitAyari, simdi: number): boolean {
  if (!kilitKuruluMu(k)) return false;
  if (k.sonAcilis === undefined || simdi < k.sonAcilis) return true;
  return simdi - k.sonAcilis >= KILIT_SURESI_MS;
}

/** Kurulu kilidi değiştirmeden önce mevcut yöntemle doğrulama: PIN kipinde `pin`, WebAuthn kipinde `webauthn`. */
export type MevcutKilitDogrulamasi = { pin?: string | undefined; webauthn?: WebAuthnOrtami | undefined };

export type KilitDegisimSonucu =
  | { sonuc: 'tamam' }
  | { sonuc: 'dogrulanamadi'; pin?: Exclude<PinSonucu, { sonuc: 'acik' }> }
  | { sonuc: 'platform_yok' };

/** Kilit kuruluysa mevcut yöntemle doğrular (eksik kayıt kurulu sayılmaz; yoneticiGonder ile aynı); değilse serbest. */
export async function mevcutKilidiDogrula(depo: CepDepo, d: MevcutKilitDogrulamasi, simdi: number): Promise<KilitDegisimSonucu> {
  const k = await depo.kilitAl();
  if (k.yontem === 'webauthn' && k.kimlikId !== undefined) {
    if (d.webauthn === undefined) return { sonuc: 'dogrulanamadi' };
    return (await webauthnDogrula(depo, d.webauthn)) ? { sonuc: 'tamam' } : { sonuc: 'dogrulanamadi' };
  }
  if (k.yontem === 'pin' && k.pinTuz !== undefined && k.pinOzet !== undefined) {
    if (d.pin === undefined) return { sonuc: 'dogrulanamadi' };
    const p = await pinDogrula(depo, d.pin, simdi);
    return p.sonuc === 'acik' ? { sonuc: 'tamam' } : { sonuc: 'dogrulanamadi', pin: p };
  }
  return { sonuc: 'tamam' };
}

/** PIN'i değiştirir; kurulu kilit varsa önce mevcut yöntemle doğrulanır, başarısızsa hiçbir şey yazılmaz. */
export async function pinDegistir(
  depo: CepDepo, yeniPin: string, mevcut: MevcutKilitDogrulamasi, simdi: number, iterasyon = PIN_ITERASYON,
): Promise<KilitDegisimSonucu> {
  if (!pinGecerliMi(yeniPin)) throw new Error('PIN 4 haneli olmalı');
  const d = await mevcutKilidiDogrula(depo, mevcut, simdi);
  if (d.sonuc !== 'tamam') return d;
  await pinKur(depo, yeniPin, iterasyon);
  return d;
}

/** WebAuthn'a geçer ya da yeniden kaydeder; kurulu kilit varsa önce mevcut yöntemle doğrulanır. */
export async function webauthnDegistir(
  depo: CepDepo, o: WebAuthnOrtami, mevcut: MevcutKilitDogrulamasi, simdi: number,
): Promise<KilitDegisimSonucu> {
  const d = await mevcutKilidiDogrula(depo, mevcut, simdi);
  if (d.sonuc !== 'tamam') return d;
  return (await webauthnKur(depo, o)) ? d : { sonuc: 'platform_yok' };
}

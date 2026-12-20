// Anahtar üretimi ve içe/dışa aktarma: X25519 (mühür), Ed25519 (imza), P-256 (Web Push, VAPID).
// Yalnız WebCrypto; tarayıcıda gizli anahtar extractable=false üretilir.
import { b64d, b64dUzunluk, b64e, kopya, type Baytlar } from './b64.js';
import { ProtokolHatasi } from './hatalar.js';

type Subtle = typeof globalThis.crypto.subtle;
/** Ortamdan bağımsız CryptoKey tipi (Node ve DOM tiplerinde ortak). */
export type KriptoAnahtari = Awaited<ReturnType<Subtle['importKey']>>;
export type AnahtarCifti = { publicKey: KriptoAnahtari; privateKey: KriptoAnahtari };
/** Bir ucun mühür ya da imza anahtarı: gizli CryptoKey + ham açık anahtar b64url. */
export type UcAnahtari = { gizli: KriptoAnahtari; acik: string };
type Kullanimlar = Parameters<Subtle['importKey']>[4];

export const ACIK_ANAHTAR_BAYT = 32;
export const P256_ACIK_BAYT = 65;

export function altKripto(): Subtle {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) throw new ProtokolHatasi('desteklenmiyor', 'WebCrypto yok');
  return subtle;
}

function ciftMi(deger: unknown): deger is AnahtarCifti {
  return typeof deger === 'object' && deger !== null && 'privateKey' in deger && 'publicKey' in deger;
}

async function ciftUret(algoritma: string, extractable: boolean, kullanim: Kullanimlar): Promise<AnahtarCifti> {
  const sonuc: unknown = await altKripto().generateKey({ name: algoritma }, extractable, kullanim);
  if (!ciftMi(sonuc)) throw new ProtokolHatasi('desteklenmiyor', `${algoritma} çifti üretilemedi`);
  return sonuc;
}

export function x25519Uret(extractable = false): Promise<AnahtarCifti> {
  return ciftUret('X25519', extractable, ['deriveBits']);
}

export function ed25519Uret(extractable = false): Promise<AnahtarCifti> {
  return ciftUret('Ed25519', extractable, ['sign', 'verify']);
}

/** Ham açık anahtar (X25519/Ed25519: 32 bayt, P-256: 65 bayt) → b64url. */
export async function acikAnahtarDisa(acik: KriptoAnahtari): Promise<string> {
  return b64e(new Uint8Array(await altKripto().exportKey('raw', acik)));
}

export function x25519AcikIceAktar(acik: string): Promise<KriptoAnahtari> {
  const ham = b64dUzunluk(acik, ACIK_ANAHTAR_BAYT);
  return altKripto().importKey('raw', ham, { name: 'X25519' }, true, []);
}

export function ed25519AcikIceAktar(acik: string): Promise<KriptoAnahtari> {
  const ham = b64dUzunluk(acik, ACIK_ANAHTAR_BAYT);
  return altKripto().importKey('raw', ham, { name: 'Ed25519' }, true, ['verify']);
}

/** P-256 ECDH açık anahtarı (Web Push p256dh, 65 bayt sıkıştırılmamış). */
export function p256AcikIceAktar(acik: string | Uint8Array): Promise<KriptoAnahtari> {
  const ham = typeof acik === 'string' ? b64dUzunluk(acik, P256_ACIK_BAYT) : kopya(acik);
  if (ham.length !== P256_ACIK_BAYT || ham[0] !== 4) throw new ProtokolHatasi('gecersiz_sema', 'P-256 açık anahtarı');
  return altKripto().importKey('raw', ham, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
}

/** P-256 gizli anahtarı (d + ham açık) JWK ile içe aktarır. */
export function p256GizliIceAktar(
  acik: string | Uint8Array,
  gizliD: string | Uint8Array,
  amac: 'ECDH' | 'ECDSA',
): Promise<KriptoAnahtari> {
  const ham = typeof acik === 'string' ? b64dUzunluk(acik, P256_ACIK_BAYT) : kopya(acik);
  const d = typeof gizliD === 'string' ? b64dUzunluk(gizliD, 32) : kopya(gizliD);
  if (ham.length !== P256_ACIK_BAYT || ham[0] !== 4 || d.length !== 32) {
    throw new ProtokolHatasi('gecersiz_sema', 'P-256 gizli anahtarı');
  }
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64e(ham.subarray(1, 33)),
    y: b64e(ham.subarray(33, 65)),
    d: b64e(d),
    ext: false,
  };
  const kullanim: Kullanimlar = amac === 'ECDH' ? ['deriveBits'] : ['sign'];
  return altKripto().importKey('jwk', jwk, { name: amac, namedCurve: 'P-256' }, false, [...kullanim]);
}

/** Gizli anahtarı PKCS8 b64url olarak dışa aktarır (yalnız Mac; anahtar extractable üretilmiş olmalı). */
export async function pkcs8Disa(gizli: KriptoAnahtari): Promise<string> {
  return b64e(new Uint8Array(await altKripto().exportKey('pkcs8', gizli)));
}

type OkpJwk = { x?: unknown };

/**
 * PKCS8 b64url gizli anahtarı çalışma anı için extractable=false içe aktarır; açık anahtar
 * geçici extractable kopyanın JWK `x` alanından türetilir.
 */
export async function pkcs8IceAktar(pkcs8: string, tur: 'X25519' | 'Ed25519'): Promise<UcAnahtari> {
  const subtle = altKripto();
  const ham = b64d(pkcs8);
  const kullanim: Kullanimlar = tur === 'X25519' ? ['deriveBits'] : ['sign'];
  const gecici = await subtle.importKey('pkcs8', ham, { name: tur }, true, kullanim);
  const jwk = (await subtle.exportKey('jwk', gecici)) as OkpJwk;
  if (typeof jwk.x !== 'string') throw new ProtokolHatasi('gecersiz_sema', 'PKCS8 açık anahtarı yok');
  const gizli = await subtle.importKey('pkcs8', ham, { name: tur }, false, kullanim);
  return { gizli, acik: jwk.x };
}

/** Uç anahtarı üretir: gizli + ham açık b64url. */
export async function ucAnahtariUret(tur: 'X25519' | 'Ed25519', extractable = false): Promise<UcAnahtari> {
  const cift = tur === 'X25519' ? await x25519Uret(extractable) : await ed25519Uret(extractable);
  return { gizli: cift.privateKey, acik: await acikAnahtarDisa(cift.publicKey) };
}

export async function ed25519Imzala(gizli: KriptoAnahtari, veri: Baytlar): Promise<Baytlar> {
  return new Uint8Array(await altKripto().sign({ name: 'Ed25519' }, gizli, veri));
}

/** Ed25519 doğrulama; bozuk girdi false döner, fırlatmaz. */
export async function ed25519Dogrula(
  acik: string | KriptoAnahtari,
  imza: string | Uint8Array,
  veri: Baytlar,
): Promise<boolean> {
  try {
    const anahtar = typeof acik === 'string' ? await ed25519AcikIceAktar(acik) : acik;
    const imzaBaytlari = typeof imza === 'string' ? b64dUzunluk(imza, 64) : kopya(imza);
    if (imzaBaytlari.length !== 64) return false;
    return await altKripto().verify({ name: 'Ed25519' }, anahtar, imzaBaytlari, veri);
  } catch {
    return false;
  }
}

export async function sha256(veri: Baytlar): Promise<Baytlar> {
  return new Uint8Array(await altKripto().digest('SHA-256', veri));
}

/** Ortam X25519, Ed25519, HKDF ve AES-GCM destekliyor mu (PWA açılış denetimi). */
export async function kriptoDestekleniyorMu(): Promise<boolean> {
  try {
    const x = await x25519Uret(false);
    const e = await ed25519Uret(false);
    const ortak = await altKripto().deriveBits({ name: 'X25519', public: x.publicKey }, x.privateKey, 256);
    const imza = await ed25519Imzala(e.privateKey, new Uint8Array(ortak));
    return await ed25519Dogrula(e.publicKey, imza, new Uint8Array(ortak));
  } catch {
    return false;
  }
}

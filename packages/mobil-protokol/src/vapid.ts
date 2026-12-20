// VAPID (RFC 8292): P-256 anahtar üretimi ve ES256 JWT.
import { b64e, utf8 } from './b64.js';
import { acikAnahtarDisa, altKripto, p256GizliIceAktar, type KriptoAnahtari } from './anahtar.js';
import { ProtokolHatasi } from './hatalar.js';

/** JWT geçerliliği: şimdi + 12 saat. */
export const VAPID_GECERLILIK_SN = 12 * 3600;

export type VapidAnahtarlari = { acik: string; gizliD: string };

/** ROLE_VAPID_ACIK (65 bayt ham açık) ve ROLE_VAPID_GIZLI (32 bayt d), ikisi de b64url. */
export async function vapidAnahtarUret(): Promise<VapidAnahtarlari> {
  const cift: unknown = await altKripto().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  if (typeof cift !== 'object' || cift === null || !('privateKey' in cift) || !('publicKey' in cift)) {
    throw new ProtokolHatasi('desteklenmiyor', 'P-256 çifti üretilemedi');
  }
  const { privateKey, publicKey } = cift as { privateKey: KriptoAnahtari; publicKey: KriptoAnahtari };
  const jwk = (await altKripto().exportKey('jwk', privateKey)) as { d?: unknown };
  if (typeof jwk.d !== 'string') throw new ProtokolHatasi('desteklenmiyor', 'VAPID d dışa aktarılamadı');
  return { acik: await acikAnahtarDisa(publicKey), gizliD: jwk.d };
}

/** VAPID imza anahtarını bir kez içe aktarır (röle önbellekler). */
export function vapidImzaAnahtari(anahtarlar: VapidAnahtarlari): Promise<KriptoAnahtari> {
  return p256GizliIceAktar(anahtarlar.acik, anahtarlar.gizliD, 'ECDSA');
}

/** Saniye cinsinden son geçerlilik (`exp`). */
export function vapidSonGecerlilik(simdiMs: number): number {
  return Math.floor(simdiMs / 1000) + VAPID_GECERLILIK_SN;
}

export type VapidJwtGirdisi = {
  /** Push uç noktasının kökeni (ör. https://fcm.googleapis.com). */
  aud: string;
  /** mailto: ya da https: iletişim adresi. */
  sub: string;
  /** NumericDate (saniye). */
  exp: number;
} & ({ gizliAnahtar: KriptoAnahtari } | VapidAnahtarlari);

/** ES256 JWS: başlık {"typ":"JWT","alg":"ES256"}, imza ham r‖s (WebCrypto ECDSA çıktısı). */
export async function vapidJwt(g: VapidJwtGirdisi): Promise<string> {
  if (!Number.isSafeInteger(g.exp) || g.exp <= 0 || g.exp > 1e11) throw new ProtokolHatasi('gecersiz_sema', 'exp saniye olmalı');
  if (!/^(mailto:|https:)/.test(g.sub)) throw new ProtokolHatasi('gecersiz_sema', 'sub mailto: ya da https: olmalı');
  const anahtar = 'gizliAnahtar' in g ? g.gizliAnahtar : await vapidImzaAnahtari(g);
  const baslik = b64e(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const iddia = b64e(utf8(JSON.stringify({ aud: g.aud, exp: g.exp, sub: g.sub })));
  const girdi = `${baslik}.${iddia}`;
  const imza = await altKripto().sign({ name: 'ECDSA', hash: 'SHA-256' }, anahtar, utf8(girdi));
  return `${girdi}.${b64e(new Uint8Array(imza))}`;
}

/** Authorization başlık değeri: `vapid t=<JWT>, k=<açık anahtar>`. */
export function vapidBasligi(jwt: string, acik: string): string {
  return `vapid t=${jwt}, k=${acik}`;
}

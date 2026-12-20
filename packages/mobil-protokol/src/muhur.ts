// Mühür (mobil-uygulama §4): geçici X25519 → HKDF-SHA256 → AES-256-GCM, AAD parametreli.
// Zarf ve eşleme katılımı bu modülü ortak kullanır.
import { b64dUzunluk, b64e, baytBirlestir, rastgeleBaytlar, utf8, type Baytlar } from './b64.js';
import { altKripto, x25519AcikIceAktar, x25519Uret, acikAnahtarDisa, type KriptoAnahtari } from './anahtar.js';
import { ProtokolHatasi } from './hatalar.js';

/** Alan ayırma etiketleri. */
export const ETIKETLER = {
  muhur: 'meanval-cep/v1/muhur',
  katilim: 'meanval-cep/v1/katilim',
  sas: 'meanval-cep/v1/sas',
  http: 'meanval-cep/v1/http',
  ws: 'meanval-cep/v1/ws',
  birlesim: 'meanval-cep/v1/birlesim',
} as const;

export const NONCE_BAYT = 12;

/** HKDF-SHA256 (extract + expand). */
export async function hkdf(ikm: Baytlar, tuz: Baytlar, bilgi: Baytlar, baytSayisi: number): Promise<Baytlar> {
  const subtle = altKripto();
  const anahtar = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bitler = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: tuz, info: bilgi }, anahtar, baytSayisi * 8);
  return new Uint8Array(bitler);
}

async function aesAnahtari(ham: Baytlar, kullanim: 'encrypt' | 'decrypt'): Promise<KriptoAnahtari> {
  return altKripto().importKey('raw', ham, { name: 'AES-GCM' }, false, [kullanim]);
}

async function muhurAnahtari(ortak: Baytlar, epk: Baytlar, aliciX: Baytlar): Promise<Baytlar> {
  return hkdf(ortak, baytBirlestir(epk, aliciX), utf8(ETIKETLER.muhur), 32);
}

export type MuhurGirdisi = {
  /** Alıcının ham X25519 açık anahtarı (b64url). */
  aliciX: string;
  duzMetin: Baytlar;
  /** AAD; epk ve nonce bilindikten sonra üretilir (başlık bunları içerir). */
  aad: (epk: string, nonce: string) => Baytlar;
};
export type MuhurCiktisi = { epk: string; nonce: string; sifreli: Baytlar; aad: Baytlar };

export async function muhurle(girdi: MuhurGirdisi): Promise<MuhurCiktisi> {
  const subtle = altKripto();
  const aliciHam = b64dUzunluk(girdi.aliciX, 32);
  const aliciAnahtar = await x25519AcikIceAktar(girdi.aliciX);
  const gecici = await x25519Uret(false);
  const epk = await acikAnahtarDisa(gecici.publicKey);
  const ortak = new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: aliciAnahtar }, gecici.privateKey, 256));
  const nonceBaytlari = rastgeleBaytlar(NONCE_BAYT);
  const nonce = b64e(nonceBaytlari);
  const aad = girdi.aad(epk, nonce);
  const anahtar = await aesAnahtari(await muhurAnahtari(ortak, b64dUzunluk(epk, 32), aliciHam), 'encrypt');
  const sifreli = await subtle.encrypt({ name: 'AES-GCM', iv: nonceBaytlari, additionalData: aad }, anahtar, girdi.duzMetin);
  return { epk, nonce, sifreli: new Uint8Array(sifreli), aad };
}

export type MuhurAcGirdisi = {
  aliciXGizli: KriptoAnahtari;
  aliciXAcik: string;
  epk: string;
  nonce: string;
  sifreli: Baytlar;
  aad: Baytlar;
};

/** Mührü açar; anahtar, nonce, AAD ya da şifreli metin bozuksa `cozulemedi`. */
export async function muhurAc(girdi: MuhurAcGirdisi): Promise<Baytlar> {
  const subtle = altKripto();
  try {
    const epkHam = b64dUzunluk(girdi.epk, 32);
    const nonceHam = b64dUzunluk(girdi.nonce, NONCE_BAYT);
    const epkAnahtar = await x25519AcikIceAktar(girdi.epk);
    const ortak = new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: epkAnahtar }, girdi.aliciXGizli, 256));
    const anahtar = await aesAnahtari(await muhurAnahtari(ortak, epkHam, b64dUzunluk(girdi.aliciXAcik, 32)), 'decrypt');
    const duz = await subtle.decrypt({ name: 'AES-GCM', iv: nonceHam, additionalData: girdi.aad }, anahtar, girdi.sifreli);
    return new Uint8Array(duz);
  } catch {
    throw new ProtokolHatasi('cozulemedi');
  }
}

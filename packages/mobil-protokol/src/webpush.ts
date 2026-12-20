// Web Push yük şifrelemesi: RFC 8291 + RFC 8188 aes128gcm (tek kayıt, rs=4096).
// Röle `auth` sırrını görmez; Mac şifreler, röle yalnız zamanında gönderir.
import { b64d, b64dUzunluk, baytBirlestir, kopya, rastgeleBaytlar, utf8, type Baytlar } from './b64.js';
import { acikAnahtarDisa, altKripto, p256AcikIceAktar, p256GizliIceAktar, type KriptoAnahtari } from './anahtar.js';
import { ProtokolHatasi } from './hatalar.js';
import { hkdf } from './muhur.js';

export const WEBPUSH_KAYIT_BOYUTU = 4096;
/** 4096 − başlık(86) − etiket(16) − ayırıcı(1). */
export const WEBPUSH_DUZ_METIN_EN_COK = 3993;
const TUZ_BAYT = 16;

export type WebPushSifreleGirdisi = {
  /** Abonelik `p256dh` (65 bayt, b64url). */
  p256dh: string;
  /** Abonelik `auth` (16 bayt, b64url). */
  auth: string;
  duzMetin: Uint8Array;
  /** Yalnız test: geçici uygulama sunucusu anahtarı (ham açık 65B + d 32B). */
  _gecici?: { acik: Uint8Array; gizliD: Uint8Array };
  /** Yalnız test: 16 baytlık tuz. */
  _tuz?: Uint8Array;
};

/** RFC 8291 bilgi dizgeleri. */
export function webPushBilgileri(uaAcik: Baytlar, asAcik: Baytlar) {
  return {
    anahtarBilgisi: baytBirlestir(utf8('WebPush: info'), new Uint8Array([0]), uaAcik, asAcik),
    cekBilgisi: baytBirlestir(utf8('Content-Encoding: aes128gcm'), new Uint8Array([0])),
    nonceBilgisi: baytBirlestir(utf8('Content-Encoding: nonce'), new Uint8Array([0])),
  };
}

/** ECDH → IKM → CEK/NONCE türetimi (şifreleme ve test çözücüsü ortak kullanır). */
export async function webPushAnahtarTuret(girdi: {
  gizli: KriptoAnahtari;
  karsiAcik: KriptoAnahtari;
  auth: Baytlar;
  uaAcik: Baytlar;
  asAcik: Baytlar;
  tuz: Baytlar;
}): Promise<{ cek: Baytlar; nonce: Baytlar }> {
  const ortak = new Uint8Array(
    await altKripto().deriveBits({ name: 'ECDH', public: girdi.karsiAcik }, girdi.gizli, 256),
  );
  const bilgi = webPushBilgileri(girdi.uaAcik, girdi.asAcik);
  const ikm = await hkdf(ortak, girdi.auth, bilgi.anahtarBilgisi, 32);
  return {
    cek: await hkdf(ikm, girdi.tuz, bilgi.cekBilgisi, 16),
    nonce: await hkdf(ikm, girdi.tuz, bilgi.nonceBilgisi, 12),
  };
}

async function geciciAnahtar(g: WebPushSifreleGirdisi['_gecici']): Promise<{ gizli: KriptoAnahtari; acik: Baytlar }> {
  if (g !== undefined) return { gizli: await p256GizliIceAktar(g.acik, g.gizliD, 'ECDH'), acik: kopya(g.acik) };
  const cift: unknown = await altKripto().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  if (typeof cift !== 'object' || cift === null || !('privateKey' in cift) || !('publicKey' in cift)) {
    throw new ProtokolHatasi('desteklenmiyor', 'P-256 çifti üretilemedi');
  }
  const { privateKey, publicKey } = cift as { privateKey: KriptoAnahtari; publicKey: KriptoAnahtari };
  return { gizli: privateKey, acik: b64d(await acikAnahtarDisa(publicKey)) };
}

/** aes128gcm gövdesi: tuz(16) ‖ rs(4, BE) ‖ idlen(1)=65 ‖ asAcik(65) ‖ şifreli(düz ‖ 0x02). */
export async function webPushSifrele(g: WebPushSifreleGirdisi): Promise<Baytlar> {
  if (g.duzMetin.length > WEBPUSH_DUZ_METIN_EN_COK) throw new ProtokolHatasi('cok_buyuk', 'push düz metni çok uzun');
  const uaAcik = b64dUzunluk(g.p256dh, 65);
  const auth = b64dUzunluk(g.auth, 16);
  const tuz = g._tuz === undefined ? rastgeleBaytlar(TUZ_BAYT) : kopya(g._tuz);
  if (tuz.length !== TUZ_BAYT) throw new ProtokolHatasi('gecersiz_sema', 'tuz 16 bayt olmalı');
  const gecici = await geciciAnahtar(g._gecici);
  const { cek, nonce } = await webPushAnahtarTuret({
    gizli: gecici.gizli,
    karsiAcik: await p256AcikIceAktar(uaAcik),
    auth,
    uaAcik,
    asAcik: gecici.acik,
    tuz,
  });
  const aes = await altKripto().importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const kayit = baytBirlestir(g.duzMetin, new Uint8Array([2]));
  const sifreli = new Uint8Array(await altKripto().encrypt({ name: 'AES-GCM', iv: nonce }, aes, kayit));
  const baslik = new Uint8Array(TUZ_BAYT + 4 + 1 + gecici.acik.length);
  baslik.set(tuz, 0);
  new DataView(baslik.buffer).setUint32(TUZ_BAYT, WEBPUSH_KAYIT_BOYUTU, false);
  baslik[TUZ_BAYT + 4] = gecici.acik.length;
  baslik.set(gecici.acik, TUZ_BAYT + 5);
  return baytBirlestir(baslik, sifreli);
}

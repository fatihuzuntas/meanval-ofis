// Telefon → röle imzalı HTTP istekleri (mobil-uygulama §8).
import { b64e, utf8, type Baytlar, kopya } from './b64.js';
import { ed25519Dogrula, ed25519Imzala, sha256, type KriptoAnahtari } from './anahtar.js';
import { ProtokolHatasi } from './hatalar.js';
import { KIMLIK22_DESENI } from './kimlik.js';
import { ETIKETLER } from './muhur.js';

export const BASLIK_CIHAZ = 'X-Cep-Cihaz';
export const BASLIK_ZAMAN = 'X-Cep-Zaman';
export const BASLIK_IMZA = 'X-Cep-Imza';

/** İmza zaman penceresi (±). */
export const HTTP_SAAT_PENCERESI_MS = 120_000;
/** Aynı imzanın tekrar sayıldığı süre (kayıt röle tarafında). */
export const HTTP_TEKRAR_PENCERESI_MS = 300_000;

export type IstekImzaGirdisi = {
  yontem: string;
  /** Yol + sorgu, ör. `/v1/zarflar?en=100`. */
  yolVeSorgu: string;
  zaman: number;
  govde: string | Uint8Array;
};

function govdeBaytlari(govde: string | Uint8Array): Baytlar {
  return typeof govde === 'string' ? utf8(govde) : kopya(govde);
}

/** "meanval-cep/v1/http\nYONTEM\nyolVeSorgu\nzaman\nb64url(SHA-256(gövde))" */
export async function istekImzaMesaji(g: IstekImzaGirdisi): Promise<string> {
  const ozet = b64e(await sha256(govdeBaytlari(g.govde)));
  return `${ETIKETLER.http}\n${g.yontem.toUpperCase()}\n${g.yolVeSorgu}\n${g.zaman}\n${ozet}`;
}

export type ImzaBasliklari = { 'X-Cep-Cihaz': string; 'X-Cep-Zaman': string; 'X-Cep-Imza': string };

export async function istekImzala(
  g: IstekImzaGirdisi & { cihazId: string; edGizli: KriptoAnahtari },
): Promise<ImzaBasliklari> {
  const imza = await ed25519Imzala(g.edGizli, utf8(await istekImzaMesaji(g)));
  return { [BASLIK_CIHAZ]: g.cihazId, [BASLIK_ZAMAN]: String(g.zaman), [BASLIK_IMZA]: b64e(imza) };
}

export type OkunanImza = { cihazId: string; zaman: number; imza: string };

/** Başlıkları okur ve biçimini denetler (ad küçük/büyük harf duyarsız okuyucu verilir). */
export function imzaBasliklariniOku(oku: (ad: string) => string | null | undefined): OkunanImza {
  const cihazId = oku(BASLIK_CIHAZ) ?? '';
  const zamanHam = oku(BASLIK_ZAMAN) ?? '';
  const imza = oku(BASLIK_IMZA) ?? '';
  if (!KIMLIK22_DESENI.test(cihazId)) throw new ProtokolHatasi('gecersiz_sema', 'cihaz başlığı');
  if (!/^[0-9]{1,16}$/.test(zamanHam)) throw new ProtokolHatasi('gecersiz_sema', 'zaman başlığı');
  if (!/^[A-Za-z0-9_-]{86}$/.test(imza)) throw new ProtokolHatasi('gecersiz_sema', 'imza başlığı');
  return { cihazId, zaman: Number(zamanHam), imza };
}

/** Zaman penceresi ve imzayı doğrular; tekrar kaydı çağıranın işidir. */
export async function istekDogrula(
  g: IstekImzaGirdisi & { imza: string; edAcik: string | KriptoAnahtari; simdi: number },
): Promise<void> {
  if (Math.abs(g.simdi - g.zaman) > HTTP_SAAT_PENCERESI_MS) throw new ProtokolHatasi('zaman_disi');
  const gecerli = await ed25519Dogrula(g.edAcik, g.imza, utf8(await istekImzaMesaji(g)));
  if (!gecerli) throw new ProtokolHatasi('imza_gecersiz');
}

// Uçtan uca zarf (mobil-uygulama §4): mühürlü yük + Ed25519 imza; röle yalnız başlığı görür.
// Başlık yük türünü ya da sınıfını taşımaz: yön, opak kimlikler, sıra, zaman, yön başına tek tip bitiş,
// gizli anahtarla türetilmiş opak birleşim ve canlı bayrağı.
import { z } from 'zod';
import { b64d, b64e, baytBirlestir, utf8, utf8Coz, type Baytlar } from './b64.js';
import { altKripto, ed25519Dogrula, ed25519Imzala, x25519AcikIceAktar, type KriptoAnahtari } from './anahtar.js';
import { ProtokolHatasi } from './hatalar.js';
import { kanonik } from './kanonik.js';
import { Kimlik22Semasi, kimlikUret, MAC_KIMLIGI, UcKimligiSemasi } from './kimlik.js';
import { ETIKETLER, hkdf, muhurAc, muhurle } from './muhur.js';
import { tekrarDenetle, type TekrarDeposu } from './tekrar.js';
import { yukSuresiDenetle, zamanDenetle, type TtlSiniri } from './ttl.js';
import { b64BaytSemasi, MacYukSemasi, TelYukSemasi, TUR_SINIFI, type MacYuk, type TelYuk } from './yukler.js';

/** Zarf JSON varsayılan üst sınırı (ROLE_ZARF_EN_BUYUK). */
export const ZARF_EN_BUYUK_VARSAYILAN = 524_288;
export const BIRLESIM_DESENI = /^[A-Za-z0-9_-]{8,43}$/;

const Tam = z.int().nonnegative();

const ZarfBaslikAlanlari = {
  v: z.literal(1),
  id: Kimlik22Semasi,
  yon: z.enum(['tm', 'mt']),
  gonderen: UcKimligiSemasi,
  alici: UcKimligiSemasi,
  sira: z.int().min(1),
  zaman: Tam,
  bitis: Tam,
  birlesim: z.string().regex(BIRLESIM_DESENI).nullable(),
  canli: z.boolean(),
  epk: b64BaytSemasi(32),
  nonce: b64BaytSemasi(12),
};

type BaslikBenzeri = {
  yon: 'tm' | 'mt';
  gonderen: string;
  alici: string;
  canli: boolean;
  birlesim: string | null;
};

// Yön-gönderen-alıcı, canlı ve birleştirme tutarlılığı.
function tutarlilikDenetle(b: BaslikBenzeri, ctx: z.RefinementCtx): void {
  const sorun = (mesaj: string) => ctx.addIssue({ code: 'custom', message: mesaj });
  if (b.yon === 'tm' && (b.gonderen === MAC_KIMLIGI || b.alici !== MAC_KIMLIGI)) sorun('tm: gonderen cihaz, alici mac olmalı');
  if (b.yon === 'mt' && (b.gonderen !== MAC_KIMLIGI || b.alici === MAC_KIMLIGI)) sorun('mt: gonderen mac, alici cihaz olmalı');
  if (b.canli && b.yon !== 'mt') sorun('canli yalnız mt');
  if (b.birlesim !== null && b.yon !== 'mt') sorun('birlesim yalnız mt');
  if (b.canli && b.birlesim !== null) sorun('canli zarf birleşmez');
}

export const ZarfBaslikSemasi = z.strictObject(ZarfBaslikAlanlari).superRefine(tutarlilikDenetle);
export const ZarfSemasi = z
  .strictObject({ ...ZarfBaslikAlanlari, sifreli: z.string().min(22).max(1_000_000).regex(/^[A-Za-z0-9_-]+$/), imza: b64BaytSemasi(64) })
  .superRefine(tutarlilikDenetle);
export type ZarfBaslik = z.infer<typeof ZarfBaslikSemasi>;
export type Zarf = z.infer<typeof ZarfSemasi>;

/** Zarftan imzalanan başlık alanlarını ayırır. */
export function zarfBasligi(zarf: Zarf): ZarfBaslik {
  const { v, id, yon, gonderen, alici, sira, zaman, bitis, birlesim, canli, epk, nonce } = zarf;
  return { v, id, yon, gonderen, alici, sira, zaman, bitis, birlesim, canli, epk, nonce };
}

function imzaMesaji(baslik: ZarfBaslik, sifreli: Baytlar): Baytlar {
  return baytBirlestir(utf8(kanonik(baslik)), new Uint8Array([0]), sifreli);
}

export type ZarfOlusturGirdisi = Omit<ZarfBaslik, 'v' | 'id' | 'epk' | 'nonce'> & {
  id?: string;
  yuk: TelYuk | MacYuk;
  /** Gönderenin Ed25519 gizli anahtarı. */
  gonderenEd: KriptoAnahtari;
  /** Alıcının ham X25519 açık anahtarı (b64url). */
  aliciX: string;
};

function yukSemasiDenetle(yon: 'tm' | 'mt', yuk: unknown): TelYuk | MacYuk {
  const sonuc = yon === 'tm' ? TelYukSemasi.safeParse(yuk) : MacYukSemasi.safeParse(yuk);
  if (!sonuc.success) throw new ProtokolHatasi('gecersiz_yuk', sonuc.error.message);
  return sonuc.data;
}

export async function zarfOlustur(girdi: ZarfOlusturGirdisi): Promise<Zarf> {
  const { yuk, gonderenEd, aliciX, id, ...alanlar } = girdi;
  const gecerliYuk = yukSemasiDenetle(alanlar.yon, yuk);
  let baslik: ZarfBaslik | undefined;
  const muhur = await muhurle({
    aliciX,
    duzMetin: utf8(JSON.stringify(gecerliYuk)),
    aad: (epk, nonce) => {
      const aday = { v: 1 as const, id: id ?? kimlikUret(), ...alanlar, epk, nonce };
      const sonuc = ZarfBaslikSemasi.safeParse(aday);
      if (!sonuc.success) throw new ProtokolHatasi('gecersiz_sema', sonuc.error.message);
      baslik = sonuc.data;
      return utf8(kanonik(baslik));
    },
  });
  if (baslik === undefined) throw new ProtokolHatasi('gecersiz_sema');
  const imza = await ed25519Imzala(gonderenEd, imzaMesaji(baslik, muhur.sifreli));
  return { ...baslik, sifreli: b64e(muhur.sifreli), imza: b64e(imza) };
}

/** Röle ve alıcı için imza denetimi; içerik açılmaz. Bozuk girdi false döner. */
export async function zarfImzaDogrula(zarf: Zarf, gonderenEdAcik: string | KriptoAnahtari): Promise<boolean> {
  let sifreli: Baytlar;
  try {
    sifreli = b64d(zarf.sifreli);
  } catch {
    return false;
  }
  return ed25519Dogrula(gonderenEdAcik, zarf.imza, imzaMesaji(zarfBasligi(zarf), sifreli));
}

/** Zarf JSON bayt boyutu. */
export function zarfBoyutu(zarf: Zarf): number {
  return utf8(JSON.stringify(zarf)).length;
}

export type ZarfAcSecenekleri = {
  aliciXGizli: KriptoAnahtari;
  /** Alıcının kendi ham X25519 açık anahtarı (HKDF tuzu için). */
  aliciXAcik: string;
  gonderenEdAcik: string | KriptoAnahtari;
  simdi: number;
  /** Yük sınıfı süre sınırları (ör. yapılandırılmış is TTL'i); sınıf üst sınırlarını aşamaz. */
  ttlSiniri?: TtlSiniri;
  /** Verilirse son adımda tekrar denetimi yapılır (kayıt çağıranın işi: `tekrarKaydet`). */
  tekrarDeposu?: TekrarDeposu;
  enBuyuk?: number;
};

export type AcilmisZarf = {
  baslik: ZarfBaslik;
  yuk: TelYuk | MacYuk;
  /** 'ayni': aynı id daha önce işlendi (yeniden işleme, yalnız teslim). null: depo verilmedi. */
  tekrar: 'yeni' | 'ayni' | null;
};

/** Alıcı denetim sırası: şema → imza → zaman penceresi → çöz → yük şeması → yük sınıfı süresi → tekrar. */
export async function zarfAc(ham: unknown, secenek: ZarfAcSecenekleri): Promise<AcilmisZarf> {
  const sema = ZarfSemasi.safeParse(ham);
  if (!sema.success) throw new ProtokolHatasi('gecersiz_sema', sema.error.message);
  const zarf = sema.data;
  if (zarfBoyutu(zarf) > (secenek.enBuyuk ?? ZARF_EN_BUYUK_VARSAYILAN)) throw new ProtokolHatasi('cok_buyuk');
  if (!(await zarfImzaDogrula(zarf, secenek.gonderenEdAcik))) throw new ProtokolHatasi('imza_gecersiz');
  const baslik = zarfBasligi(zarf);
  zamanDenetle(baslik, secenek.simdi);
  const duz = await muhurAc({
    aliciXGizli: secenek.aliciXGizli,
    aliciXAcik: secenek.aliciXAcik,
    epk: baslik.epk,
    nonce: baslik.nonce,
    sifreli: b64d(zarf.sifreli),
    aad: utf8(kanonik(baslik)),
  });
  let yukHam: unknown;
  try {
    yukHam = JSON.parse(utf8Coz(duz));
  } catch {
    throw new ProtokolHatasi('gecersiz_yuk', 'JSON değil');
  }
  const yuk = yukSemasiDenetle(baslik.yon, yukHam);
  try {
    yukSuresiDenetle(TUR_SINIFI[yuk.tur], baslik.zaman, secenek.simdi, secenek.ttlSiniri);
  } catch (hata) {
    if (hata instanceof ProtokolHatasi) throw new ProtokolHatasi(hata.kod, hata.message, 'islemId' in yuk ? yuk.islemId : undefined);
    throw hata;
  }
  if (secenek.tekrarDeposu === undefined) return { baslik, yuk, tekrar: null };
  const tekrar = await tekrarDenetle(secenek.tekrarDeposu, baslik);
  if (tekrar === 'tekrar') throw new ProtokolHatasi('tekrar');
  return { baslik, yuk, tekrar };
}

/**
 * Opak birleştirme anahtarı: HKDF(X25519(macXGizli, cihazXAcik), tuz = etiket, bilgi = ham anahtar) → 16 bayt.
 * Röle iki açık anahtarı bilse de ortak sırrı bilmez; sabit tür adlarından anahtarı yeniden üretemez.
 */
export async function birlesimAnahtari(gizliX: KriptoAnahtari, karsiXAcik: string, anahtar: string): Promise<string> {
  const karsi = await x25519AcikIceAktar(karsiXAcik);
  const ortak = new Uint8Array(await altKripto().deriveBits({ name: 'X25519', public: karsi }, gizliX, 256));
  return b64e(await hkdf(ortak, utf8(ETIKETLER.birlesim), utf8(anahtar), 16));
}

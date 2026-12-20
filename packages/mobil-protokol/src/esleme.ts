// QR + SAS eşleme (mobil-uygulama §6).
import { z } from 'zod';
import { b64d, b64dUzunluk, b64e, baytBirlestir, utf8, utf8Coz, type Baytlar } from './b64.js';
import { altKripto, ed25519Dogrula, ed25519Imzala, sha256, type KriptoAnahtari } from './anahtar.js';
import { ProtokolHatasi } from './hatalar.js';
import { kanonik } from './kanonik.js';
import { Kimlik22Semasi } from './kimlik.js';
import { ETIKETLER, muhurAc, muhurle } from './muhur.js';
import { SAAT_KAYMASI_MS } from './ttl.js';
import { b64BaytSemasi } from './yukler.js';

/** Eşleme penceresi. */
export const ESLEME_SURESI_MS = 5 * 60_000;
export const ESLEME_KOD_BAYT = 16;

function loopbackMu(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

/** Röle kökü: https ya da loopback http; yol, sorgu, parça yok, sonda / yok. */
export const RoleKokuSemasi = z
  .string()
  .max(512)
  .refine((deger) => {
    try {
      const u = new URL(deger);
      if (u.origin !== deger) return false;
      return u.protocol === 'https:' || (u.protocol === 'http:' && loopbackMu(u.hostname));
    } catch {
      return false;
    }
  }, 'röle kökü geçersiz');

export const EslemeQrSemasi = z.strictObject({
  v: z.literal(1),
  r: RoleKokuSemasi,
  e: Kimlik22Semasi,
  k: b64BaytSemasi(ESLEME_KOD_BAYT),
  x: b64BaytSemasi(32),
  s: b64BaytSemasi(32),
});
export type EslemeQr = z.infer<typeof EslemeQrSemasi>;

const KatilimAadAlanlari = {
  v: z.literal(1),
  eslemeId: Kimlik22Semasi,
  cihazId: Kimlik22Semasi,
  telX: b64BaytSemasi(32),
  telE: b64BaytSemasi(32),
  epk: b64BaytSemasi(32),
  nonce: b64BaytSemasi(12),
};
export const EslemeKatilimSemasi = z.strictObject({
  ...KatilimAadAlanlari,
  sifreli: z.string().min(22).max(4096).regex(/^[A-Za-z0-9_-]+$/),
  imza: b64BaytSemasi(64),
});
export type EslemeKatilim = z.infer<typeof EslemeKatilimSemasi>;

const KatilimDuzSemasi = z.strictObject({ kanit: b64BaytSemasi(32), zaman: z.int().nonnegative() });

/** QR metni: `${r}/#e=${b64url(utf8(kanonik(yük)))}`; röle kodu görmez (parça). */
export function qrMetniUret(qr: EslemeQr): string {
  const gecerli = EslemeQrSemasi.parse(qr);
  return `${gecerli.r}/#e=${b64e(utf8(kanonik(gecerli)))}`;
}

/** Parça (`#e=...` ya da `e=...`) içinden QR yükü. */
export function eslemeParcasiCoz(parca: string): EslemeQr {
  const ham = parca.startsWith('#') ? parca.slice(1) : parca;
  if (!ham.startsWith('e=')) throw new ProtokolHatasi('gecersiz_sema', 'eşleme parçası yok');
  let yuk: unknown;
  try {
    yuk = JSON.parse(utf8Coz(b64d(ham.slice(2))));
  } catch {
    throw new ProtokolHatasi('gecersiz_sema', 'eşleme parçası çözülemedi');
  }
  const sonuc = EslemeQrSemasi.safeParse(yuk);
  if (!sonuc.success) throw new ProtokolHatasi('gecersiz_sema', sonuc.error.message);
  return sonuc.data;
}

export function qrMetniCoz(metin: string): EslemeQr {
  const ayrac = metin.indexOf('/#');
  if (ayrac < 0) throw new ProtokolHatasi('gecersiz_sema', 'QR metni biçimsiz');
  const qr = eslemeParcasiCoz(metin.slice(ayrac + 1));
  if (metin.slice(0, ayrac) !== qr.r) throw new ProtokolHatasi('koken_uyusmuyor');
  return qr;
}

/** PWA kökeni QR'daki röle köküyle aynı olmalı; yalnız iki taraf da loopback ise gevşer. */
export function kokenDenetle(roleUrl: string, koken: string): void {
  if (roleUrl === koken) return;
  try {
    if (loopbackMu(new URL(roleUrl).hostname) && loopbackMu(new URL(koken).hostname)) return;
  } catch {
    // aşağıda reddedilir
  }
  throw new ProtokolHatasi('koken_uyusmuyor');
}

type KanitAlanlari = { eslemeId: string; cihazId: string; telX: string; telE: string };

function kanitMesaji(a: KanitAlanlari): Baytlar {
  return utf8(`${ETIKETLER.katilim}|${a.eslemeId}|${a.cihazId}|${a.telX}|${a.telE}`);
}

async function kanitAnahtari(kod: string, kullanim: 'sign' | 'verify'): Promise<KriptoAnahtari> {
  return altKripto().importKey('raw', b64dUzunluk(kod, ESLEME_KOD_BAYT), { name: 'HMAC', hash: 'SHA-256' }, false, [kullanim]);
}

/** kanit = b64url(HMAC-SHA256(b64d(kod), etiket|eslemeId|cihazId|telX|telE)). */
export async function katilimKanitiHesapla(kod: string, a: KanitAlanlari): Promise<string> {
  const imza = await altKripto().sign('HMAC', await kanitAnahtari(kod, 'sign'), kanitMesaji(a));
  return b64e(new Uint8Array(imza));
}

/** Sabit zamanlı kanıt doğrulaması (WebCrypto HMAC verify). */
export async function katilimKanitiDogrula(kod: string, a: KanitAlanlari, kanit: string): Promise<boolean> {
  try {
    return await altKripto().verify('HMAC', await kanitAnahtari(kod, 'verify'), b64dUzunluk(kanit, 32), kanitMesaji(a));
  } catch {
    return false;
  }
}

function katilimAad(k: Omit<EslemeKatilim, 'sifreli' | 'imza'>): Baytlar {
  const { v, eslemeId, cihazId, telX, telE, epk, nonce } = k;
  return utf8(kanonik({ v, eslemeId, cihazId, telX, telE, epk, nonce }));
}

function katilimImzaMesaji(aad: Baytlar, sifreli: Baytlar): Baytlar {
  return baytBirlestir(aad, new Uint8Array([0]), sifreli);
}

export type KatilimOlusturGirdisi = {
  qr: EslemeQr;
  cihazId: string;
  telX: string;
  telE: string;
  /** Telefonun Ed25519 gizli anahtarı. */
  telEdGizli: KriptoAnahtari;
  zaman: number;
};

export async function katilimOlustur(g: KatilimOlusturGirdisi): Promise<EslemeKatilim> {
  const alanlar = { eslemeId: g.qr.e, cihazId: g.cihazId, telX: g.telX, telE: g.telE };
  const kanit = await katilimKanitiHesapla(g.qr.k, alanlar);
  const muhur = await muhurle({
    aliciX: g.qr.x,
    duzMetin: utf8(JSON.stringify({ kanit, zaman: g.zaman })),
    aad: (epk, nonce) => katilimAad({ v: 1, ...alanlar, epk, nonce }),
  });
  const imza = await ed25519Imzala(g.telEdGizli, katilimImzaMesaji(muhur.aad, muhur.sifreli));
  return EslemeKatilimSemasi.parse({
    v: 1,
    ...alanlar,
    epk: muhur.epk,
    nonce: muhur.nonce,
    sifreli: b64e(muhur.sifreli),
    imza: b64e(imza),
  });
}

/** Röle: telefonun telE anahtarına sahip olduğunu doğrular (içerik açılmaz). */
export async function katilimImzaDogrula(katilim: EslemeKatilim): Promise<boolean> {
  try {
    const mesaj = katilimImzaMesaji(katilimAad(katilim), b64d(katilim.sifreli));
    return await ed25519Dogrula(katilim.telE, katilim.imza, mesaj);
  } catch {
    return false;
  }
}

export type KatilimAcGirdisi = {
  macXGizli: KriptoAnahtari;
  macXAcik: string;
  /** Host belleğindeki tek kullanımlık kod. */
  kod: string;
  /** Beklenen eşleme kimliği. */
  eslemeId: string;
  simdi: number;
};
export type AcilmisKatilim = { cihazId: string; telX: string; telE: string; zaman: number };

/** Mac: şema → imza → mühür → kanıt (sabit zamanlı) → zaman. */
export async function katilimAc(ham: unknown, g: KatilimAcGirdisi): Promise<AcilmisKatilim> {
  const sema = EslemeKatilimSemasi.safeParse(ham);
  if (!sema.success) throw new ProtokolHatasi('gecersiz_sema', sema.error.message);
  const k = sema.data;
  if (k.eslemeId !== g.eslemeId) throw new ProtokolHatasi('kanit_gecersiz', 'eşleme kimliği uyuşmuyor');
  if (!(await katilimImzaDogrula(k))) throw new ProtokolHatasi('imza_gecersiz');
  const duz = await muhurAc({
    aliciXGizli: g.macXGizli,
    aliciXAcik: g.macXAcik,
    epk: k.epk,
    nonce: k.nonce,
    sifreli: b64d(k.sifreli),
    aad: katilimAad(k),
  });
  let icerik: z.infer<typeof KatilimDuzSemasi>;
  try {
    icerik = KatilimDuzSemasi.parse(JSON.parse(utf8Coz(duz)));
  } catch {
    throw new ProtokolHatasi('gecersiz_yuk');
  }
  const alanlar = { eslemeId: k.eslemeId, cihazId: k.cihazId, telX: k.telX, telE: k.telE };
  if (!(await katilimKanitiDogrula(g.kod, alanlar, icerik.kanit))) throw new ProtokolHatasi('kanit_gecersiz');
  if (Math.abs(icerik.zaman - g.simdi) > SAAT_KAYMASI_MS + ESLEME_SURESI_MS) throw new ProtokolHatasi('zaman_disi');
  return { cihazId: k.cihazId, telX: k.telX, telE: k.telE, zaman: icerik.zaman };
}

export type SasGirdisi = { macX: string; macE: string; telX: string; telE: string; eslemeId: string };

/** SAS: SHA-256(etiket|macX|macE|telX|telE|eslemeId) ilk 4 bayt BE uint32 mod 1e6, 6 hane. */
export async function sasHesapla(g: SasGirdisi): Promise<string> {
  const ozet = await sha256(utf8(`${ETIKETLER.sas}|${g.macX}|${g.macE}|${g.telX}|${g.telE}|${g.eslemeId}`));
  const sayi = new DataView(ozet.buffer, ozet.byteOffset, 4).getUint32(0, false);
  return String(sayi % 1_000_000).padStart(6, '0');
}

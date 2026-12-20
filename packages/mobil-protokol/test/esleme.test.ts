import { describe, expect, it } from 'vitest';
import {
  b64d, b64e, eslemeParcasiCoz, EslemeQrSemasi, istekDogrula, istekImzala, imzaBasliklariniOku, katilimAc,
  katilimImzaDogrula, katilimOlustur, kimlikUret, kokenDenetle, pkcs8Disa, pkcs8IceAktar, ProtokolHatasi,
  qrMetniCoz, qrMetniUret, rastgeleBaytlar, sasHesapla, ucAnahtariUret, x25519Uret, acikAnahtarDisa,
  BASLIK_IMZA, type EslemeQr,
} from '../src/index.js';

const SIMDI = 1_800_000_000_000;

async function hataKodu(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
    return 'yok';
  } catch (e) {
    return e instanceof ProtokolHatasi ? e.kod : `baska: ${String(e)}`;
  }
}

// Mac anahtarları Keychain'e PKCS8 olarak yazılır; çalışma anında extractable=false içe aktarılır.
const macXHam = await x25519Uret(true);
const macX = await pkcs8IceAktar(await pkcs8Disa(macXHam.privateKey), 'X25519');
const macE = await ucAnahtariUret('Ed25519');
const telX = await ucAnahtariUret('X25519');
const telE = await ucAnahtariUret('Ed25519');

const qr: EslemeQr = {
  v: 1,
  r: 'https://cep.ornek.example',
  e: kimlikUret(),
  k: b64e(rastgeleBaytlar(16)),
  x: macX.acik,
  s: macE.acik,
};

describe('PKCS8 içe aktarma', () => {
  it('açık anahtar korunur, gizli anahtar çıkarılamaz', async () => {
    expect(macX.acik).toBe(await acikAnahtarDisa(macXHam.publicKey));
    expect(macX.gizli.extractable).toBe(false);
  });
});

describe('eşleme QR', () => {
  it('QR metni gidiş-dönüş; kod parçada (röle görmez)', () => {
    const metin = qrMetniUret(qr);
    expect(metin.startsWith('https://cep.ornek.example/#e=')).toBe(true);
    expect(qrMetniCoz(metin)).toEqual(qr);
    expect(eslemeParcasiCoz(new URL(metin).hash)).toEqual(qr);
  });

  it('kök deseni: sonda /, yol, sorgu ve dış http reddedilir; loopback http serbest', () => {
    for (const r of ['https://cep.ornek.example/', 'https://a.com/yol', 'https://a.com?x=1', 'http://ornek.com', 'ftp://a.com']) {
      expect(EslemeQrSemasi.safeParse({ ...qr, r }).success, r).toBe(false);
    }
    for (const r of ['http://127.0.0.1:8787', 'http://localhost:5173', 'http://[::1]:8787']) {
      expect(EslemeQrSemasi.safeParse({ ...qr, r }).success, r).toBe(true);
    }
  });

  it('bozuk parça ve kök uyuşmazlığı', async () => {
    expect(await hataKodu(() => eslemeParcasiCoz('#x=1'))).toBe('gecersiz_sema');
    expect(await hataKodu(() => eslemeParcasiCoz('#e=@@'))).toBe('gecersiz_sema');
    const metin = qrMetniUret(qr).replace('https://cep.ornek.example', 'https://kotu.example');
    expect(await hataKodu(() => qrMetniCoz(metin))).toBe('koken_uyusmuyor');
  });

  it('köken denetimi yalnız loopback geliştirmede gevşer', async () => {
    expect(await hataKodu(() => kokenDenetle('https://cep.ornek.example', 'https://cep.ornek.example'))).toBe('yok');
    expect(await hataKodu(() => kokenDenetle('http://127.0.0.1:8787', 'http://localhost:5173'))).toBe('yok');
    expect(await hataKodu(() => kokenDenetle('https://cep.ornek.example', 'https://baska.com'))).toBe('koken_uyusmuyor');
    expect(await hataKodu(() => kokenDenetle('https://cep.ornek.example', 'http://127.0.0.1:8787'))).toBe('koken_uyusmuyor');
  });
});

describe('eşleme katılımı', () => {
  const cihazId = kimlikUret();
  const olustur = (ek: Partial<EslemeQr> = {}) =>
    katilimOlustur({ qr: { ...qr, ...ek }, cihazId, telX: telX.acik, telE: telE.acik, telEdGizli: telE.gizli, zaman: SIMDI });
  const ac = (k: unknown, ek: { kod?: string; simdi?: number; eslemeId?: string } = {}) =>
    katilimAc(k, { macXGizli: macX.gizli, macXAcik: macX.acik, kod: qr.k, eslemeId: qr.e, simdi: SIMDI, ...ek });

  it('röle imzayı doğrular, Mac kanıtı açar', async () => {
    const k = await olustur();
    expect(await katilimImzaDogrula(k)).toBe(true);
    expect(await ac(k)).toEqual({ cihazId, telX: telX.acik, telE: telE.acik, zaman: SIMDI });
  });

  it('yanlış kod, yanlış eşleme, bozuk imza, zaman dışı reddedilir', async () => {
    const k = await olustur();
    expect(await hataKodu(ac(k, { kod: b64e(rastgeleBaytlar(16)) }))).toBe('kanit_gecersiz');
    expect(await hataKodu(ac(k, { eslemeId: kimlikUret() }))).toBe('kanit_gecersiz');
    expect(await hataKodu(ac(k, { simdi: SIMDI + 11 * 60_000 }))).toBe('zaman_disi');
    const imza = b64d(k.imza);
    imza[3] = (imza[3] ?? 0) ^ 4;
    expect(await katilimImzaDogrula({ ...k, imza: b64e(imza) })).toBe(false);
    expect(await hataKodu(ac({ ...k, imza: b64e(imza) }))).toBe('imza_gecersiz');
    // telE değiştirilirse imza düşer (sahiplik kanıtı).
    expect(await katilimImzaDogrula({ ...k, telE: macE.acik })).toBe(false);
  });

  it('başka Mac anahtarına mühürlenmiş katılım açılmaz', async () => {
    const baska = await ucAnahtariUret('X25519');
    const k = await olustur({ x: baska.acik });
    expect(await hataKodu(ac(k))).toBe('cozulemedi');
  });

  it('SAS iki tarafta eşit, 6 hane, girdiye duyarlı', async () => {
    const girdi = { macX: macX.acik, macE: macE.acik, telX: telX.acik, telE: telE.acik, eslemeId: qr.e };
    const telefon = await sasHesapla(girdi);
    const masaustu = await sasHesapla({ ...girdi });
    expect(telefon).toMatch(/^\d{6}$/);
    expect(masaustu).toBe(telefon);
    expect(await sasHesapla({ ...girdi, eslemeId: kimlikUret() })).not.toBe(telefon);
  });
});

describe('imzalı HTTP', () => {
  const cihazId = kimlikUret();
  const istek = { yontem: 'POST', yolVeSorgu: '/v1/zarf', zaman: SIMDI, govde: '{"a":1}' };

  it('imzalar, başlıkları okur ve doğrular', async () => {
    const basliklar = await istekImzala({ ...istek, cihazId, edGizli: telE.gizli });
    const okunan = imzaBasliklariniOku((ad) => (basliklar as Record<string, string>)[ad]);
    expect(okunan).toEqual({ cihazId, zaman: SIMDI, imza: basliklar[BASLIK_IMZA] });
    await expect(istekDogrula({ ...istek, imza: okunan.imza, edAcik: telE.acik, simdi: SIMDI + 120_000 })).resolves.toBeUndefined();
  });

  it('±120 sn dışı, değişmiş gövde/yol/yöntem ve yabancı anahtar reddedilir', async () => {
    const { 'X-Cep-Imza': imza } = await istekImzala({ ...istek, cihazId, edGizli: telE.gizli });
    const dogrula = (ek: Partial<typeof istek> & { simdi?: number; edAcik?: string }) =>
      istekDogrula({ ...istek, imza, edAcik: telE.acik, simdi: SIMDI, ...ek });
    expect(await hataKodu(dogrula({ simdi: SIMDI + 120_001 }))).toBe('zaman_disi');
    expect(await hataKodu(dogrula({ simdi: SIMDI - 120_001 }))).toBe('zaman_disi');
    expect(await hataKodu(dogrula({ govde: '{"a":2}' }))).toBe('imza_gecersiz');
    expect(await hataKodu(dogrula({ yolVeSorgu: '/v1/zarf?x=1' }))).toBe('imza_gecersiz');
    expect(await hataKodu(dogrula({ yontem: 'PUT' }))).toBe('imza_gecersiz');
    expect(await hataKodu(dogrula({ edAcik: macE.acik }))).toBe('imza_gecersiz');
  });

  it('boş gövde boş baytın özetiyle imzalanır; biçimsiz başlık reddedilir', async () => {
    const b = await istekImzala({ yontem: 'get', yolVeSorgu: '/v1/durum', zaman: SIMDI, govde: new Uint8Array(), cihazId, edGizli: telE.gizli });
    await expect(istekDogrula({ yontem: 'GET', yolVeSorgu: '/v1/durum', zaman: SIMDI, govde: '', imza: b['X-Cep-Imza'], edAcik: telE.acik, simdi: SIMDI })).resolves.toBeUndefined();
    expect(await hataKodu(() => imzaBasliklariniOku(() => null))).toBe('gecersiz_sema');
    expect(await hataKodu(() => imzaBasliklariniOku((ad) => ({ ...b, 'X-Cep-Zaman': '1e3' } as Record<string, string>)[ad]))).toBe('gecersiz_sema');
  });
});

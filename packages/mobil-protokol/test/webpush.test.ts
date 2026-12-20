import { describe, expect, it } from 'vitest';
import {
  altKripto, b64d, b64e, p256AcikIceAktar, p256GizliIceAktar, ProtokolHatasi, utf8, utf8Coz,
  webPushAnahtarTuret, webPushSifrele, WEBPUSH_DUZ_METIN_EN_COK, type Baytlar,
} from '../src/index.js';

// RFC 8291 Ek A test vektörü.
const RFC = {
  duzMetin: 'When I grow up, I want to be a watermelon',
  asAcik: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asGizli: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaAcik: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaGizli: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  tuz: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  mesaj:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** Test içi RFC 8188 çözücü (tek kayıt). */
async function webPushCoz(govde: Baytlar, uaAcik: string, uaGizliD: string, auth: string): Promise<Baytlar> {
  const tuz = govde.slice(0, 16);
  const rs = new DataView(govde.buffer, govde.byteOffset + 16, 4).getUint32(0, false);
  const idlen = govde[20] ?? 0;
  const asAcik = govde.slice(21, 21 + idlen);
  const sifreli = govde.slice(21 + idlen);
  expect(rs).toBe(4096);
  expect(sifreli.length).toBeLessThanOrEqual(rs);
  const { cek, nonce } = await webPushAnahtarTuret({
    gizli: await p256GizliIceAktar(uaAcik, uaGizliD, 'ECDH'),
    karsiAcik: await p256AcikIceAktar(asAcik),
    auth: b64d(auth),
    uaAcik: b64d(uaAcik),
    asAcik,
    tuz,
  });
  const aes = await altKripto().importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const kayit = new Uint8Array(await altKripto().decrypt({ name: 'AES-GCM', iv: nonce }, aes, sifreli));
  let son = kayit.length - 1;
  while (son >= 0 && kayit[son] === 0) son--;
  expect(kayit[son]).toBe(2);
  return kayit.slice(0, son);
}

describe('Web Push aes128gcm (RFC 8291)', () => {
  it('Ek A test vektörünü bayt bayt üretir', async () => {
    const govde = await webPushSifrele({
      p256dh: RFC.uaAcik,
      auth: RFC.auth,
      duzMetin: utf8(RFC.duzMetin),
      _gecici: { acik: b64d(RFC.asAcik), gizliD: b64d(RFC.asGizli) },
      _tuz: b64d(RFC.tuz),
    });
    expect(b64e(govde)).toBe(RFC.mesaj);
  });

  it('Ek A mesajını test çözücüsü açar', async () => {
    const duz = await webPushCoz(b64d(RFC.mesaj), RFC.uaAcik, RFC.uaGizli, RFC.auth);
    expect(utf8Coz(duz)).toBe(RFC.duzMetin);
  });

  it('rastgele geçici anahtar ve tuzla gidiş-dönüş', async () => {
    const metin = JSON.stringify({ v: 1, baslik: 'Sabah hatırlatması', govde: 'Hatırlatma' });
    const a = await webPushSifrele({ p256dh: RFC.uaAcik, auth: RFC.auth, duzMetin: utf8(metin) });
    const b = await webPushSifrele({ p256dh: RFC.uaAcik, auth: RFC.auth, duzMetin: utf8(metin) });
    expect(b64e(a)).not.toBe(b64e(b));
    expect(utf8Coz(await webPushCoz(a, RFC.uaAcik, RFC.uaGizli, RFC.auth))).toBe(metin);
  });

  it('en çok 3993 bayt düz metin kabul eder, fazlasını reddeder', async () => {
    const sinir = new Uint8Array(WEBPUSH_DUZ_METIN_EN_COK).fill(65);
    const govde = await webPushSifrele({ p256dh: RFC.uaAcik, auth: RFC.auth, duzMetin: sinir });
    expect(govde.length).toBe(4096);
    await expect(
      webPushSifrele({ p256dh: RFC.uaAcik, auth: RFC.auth, duzMetin: new Uint8Array(WEBPUSH_DUZ_METIN_EN_COK + 1) }),
    ).rejects.toBeInstanceOf(ProtokolHatasi);
  });

  it('bozuk p256dh/auth uzunluğunu reddeder', async () => {
    await expect(webPushSifrele({ p256dh: RFC.auth, auth: RFC.auth, duzMetin: utf8('x') })).rejects.toThrow();
    await expect(webPushSifrele({ p256dh: RFC.uaAcik, auth: RFC.tuz + 'AA', duzMetin: utf8('x') })).rejects.toThrow();
  });
});

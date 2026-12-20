import { describe, expect, it } from 'vitest';
import {
  altKripto, b64d, p256AcikIceAktar, ProtokolHatasi, utf8, utf8Coz, vapidAnahtarUret, vapidBasligi,
  vapidImzaAnahtari, vapidJwt, vapidSonGecerlilik,
} from '../src/index.js';

async function imzaDogrula(jwt: string, acik: string): Promise<boolean> {
  const [b, i, imza] = jwt.split('.') as [string, string, string];
  const ham = b64d(acik);
  const anahtar = await altKripto().importKey('raw', ham, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return altKripto().verify({ name: 'ECDSA', hash: 'SHA-256' }, anahtar, b64d(imza), utf8(`${b}.${i}`));
}

describe('VAPID', () => {
  it('anahtar biçimi: 65 bayt sıkıştırılmamış açık, 32 bayt d', async () => {
    const a = await vapidAnahtarUret();
    expect(b64d(a.acik).length).toBe(65);
    expect(b64d(a.acik)[0]).toBe(4);
    expect(b64d(a.gizliD).length).toBe(32);
    await expect(p256AcikIceAktar(a.acik)).resolves.toBeTruthy();
  });

  it('ES256 JWT WebCrypto ile doğrulanır; aud/exp/sub içerir', async () => {
    const a = await vapidAnahtarUret();
    const exp = vapidSonGecerlilik(1_800_000_000_000);
    expect(exp).toBe(1_800_000_000 + 12 * 3600);
    const jwt = await vapidJwt({ aud: 'https://fcm.googleapis.com', sub: 'mailto:ops@example.com', exp, ...a });
    const [baslik, iddia, imza] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(utf8Coz(b64d(baslik)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(utf8Coz(b64d(iddia)))).toEqual({ aud: 'https://fcm.googleapis.com', exp, sub: 'mailto:ops@example.com' });
    expect(b64d(imza).length).toBe(64);
    expect(await imzaDogrula(jwt, a.acik)).toBe(true);
    const baska = await vapidAnahtarUret();
    expect(await imzaDogrula(jwt, baska.acik)).toBe(false);
    // Önceden içe aktarılmış anahtarla da aynı doğrulama.
    const jwt2 = await vapidJwt({ aud: 'https://x.example', sub: 'https://meanval.com', exp, gizliAnahtar: await vapidImzaAnahtari(a) });
    expect(await imzaDogrula(jwt2, a.acik)).toBe(true);
    expect(vapidBasligi(jwt, a.acik)).toBe(`vapid t=${jwt}, k=${a.acik}`);
  });

  it('milisaniye exp ve geçersiz sub reddedilir', async () => {
    const a = await vapidAnahtarUret();
    await expect(vapidJwt({ aud: 'https://x', sub: 'mailto:a@b', exp: 1_800_000_000_000, ...a })).rejects.toBeInstanceOf(ProtokolHatasi);
    await expect(vapidJwt({ aud: 'https://x', sub: 'a@b', exp: 1_800_000_000, ...a })).rejects.toBeInstanceOf(ProtokolHatasi);
  });
});

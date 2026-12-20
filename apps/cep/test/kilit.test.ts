import { describe, expect, it } from 'vitest';
import { BellekDepo } from '../src/cekirdek/depo.js';
import {
  KILIT_SURESI_MS,
  kilitGerekliMi,
  PIN_BEKLEME_MS,
  pinDegistir,
  pinDogrula,
  pinKur,
  webauthnDegistir,
  webauthnDogrula,
  webauthnKur,
  type WebAuthnOrtami,
} from '../src/cekirdek/kilit.js';

const SIMDI = 1_800_000_000_000;

function sahteWebAuthn(ek: Partial<WebAuthnOrtami> = {}): WebAuthnOrtami & { olusturmalar: CredentialCreationOptions[] } {
  const olusturmalar: CredentialCreationOptions[] = [];
  return {
    olusturmalar,
    hostname: 'cep.ornek.test',
    platformVarMi: async () => true,
    olustur: async (s) => {
      olusturmalar.push(s);
      return { rawId: new Uint8Array([1, 2, 3]).buffer };
    },
    al: async () => ({}),
    ...ek,
  };
}

describe('uygulama PIN’i', () => {
  it('PBKDF2 (310000) ile doğru PIN açar, özet düz PIN içermez', async () => {
    const depo = new BellekDepo();
    await pinKur(depo, '4829');
    expect(depo.kilit.iterasyon).toBe(310_000);
    expect(depo.kilit.pinUzunluk).toBe(4);
    expect(JSON.stringify(depo.kilit)).not.toContain('4829');
    expect(await pinDogrula(depo, '4829', SIMDI)).toEqual({ sonuc: 'acik' });
    expect(depo.kilit.sonAcilis).toBe(SIMDI);
  });

  it('eski, daha uzun PIN doğrulamada çalışır (pinUzunluk yok)', async () => {
    const depo = new BellekDepo();
    await pinKur(depo, '1234', 1000);
    const eski = { ...depo.kilit };
    delete eski.pinUzunluk;
    await depo.kilitYaz(eski);
    expect(await pinDogrula(depo, '9999', SIMDI)).toMatchObject({ sonuc: 'yanlis' });
  });

  it('5 yanlışta 5 dk bekleme; beklemede doğru PIN de reddedilir', async () => {
    const depo = new BellekDepo();
    await pinKur(depo, '1234', 1000);
    for (let i = 1; i <= 4; i += 1) {
      expect(await pinDogrula(depo, '0000', SIMDI)).toEqual({ sonuc: 'yanlis', kalan: 5 - i });
    }
    expect(await pinDogrula(depo, '0000', SIMDI)).toEqual({ sonuc: 'bekle', beklemeBitis: SIMDI + PIN_BEKLEME_MS });
    expect(await pinDogrula(depo, '1234', SIMDI + 1000)).toMatchObject({ sonuc: 'bekle' });
    expect(await pinDogrula(depo, '1234', SIMDI + PIN_BEKLEME_MS)).toEqual({ sonuc: 'acik' });
    expect(depo.kilit.yanlis).toBe(0);
  });

  it('geçersiz PIN biçimi kurulmaz', async () => {
    await expect(pinKur(new BellekDepo(), '12')).rejects.toThrow();
    await expect(pinKur(new BellekDepo(), '12345')).rejects.toThrow();
    await expect(pinKur(new BellekDepo(), '12a4')).rejects.toThrow();
  });
});

describe('WebAuthn kilidi', () => {
  it('platform doğrulayıcısı yoksa kurulmaz; PIN yolu kalır', async () => {
    const depo = new BellekDepo();
    expect(await webauthnKur(depo, sahteWebAuthn({ platformVarMi: async () => false }))).toBe(false);
    expect(depo.kilit.yontem).toBe('yok');
    await pinKur(depo, '2468', 1000);
    expect(depo.kilit.yontem).toBe('pin');
  });

  it('platform doğrulayıcısıyla kurulur ve doğrulanır', async () => {
    const depo = new BellekDepo();
    const o = sahteWebAuthn();
    expect(await webauthnKur(depo, o)).toBe(true);
    expect(depo.kilit).toMatchObject({ yontem: 'webauthn', kimlikId: 'AQID' });
    const pk = o.olusturmalar[0]?.publicKey;
    expect(pk?.rp).toEqual({ name: 'Meanval', id: 'cep.ornek.test' });
    expect(pk?.authenticatorSelection).toMatchObject({ authenticatorAttachment: 'platform', userVerification: 'required' });
    expect(pk?.pubKeyCredParams.map((p) => p.alg)).toEqual([-7, -8]);
    expect(await webauthnDogrula(depo, o)).toBe(true);
    expect(await webauthnDogrula(depo, sahteWebAuthn({ al: async () => Promise.reject(new Error('iptal')) }))).toBe(false);
  });
});

describe('kurulu kilidi değiştirme', () => {
  it('PIN kipinde mevcut PIN olmadan ya da yanlışla PIN değişmez; doğruyla değişir', async () => {
    const depo = new BellekDepo();
    await pinKur(depo, '1234', 1000);
    const once = { ...depo.kilit };
    expect(await pinDegistir(depo, '5678', {}, SIMDI, 1000)).toEqual({ sonuc: 'dogrulanamadi' });
    expect(await pinDegistir(depo, '5678', { pin: '0000' }, SIMDI, 1000)).toEqual({ sonuc: 'dogrulanamadi', pin: { sonuc: 'yanlis', kalan: 4 } });
    expect(depo.kilit.pinOzet).toBe(once.pinOzet);
    expect(await pinDegistir(depo, '5678', { pin: '1234' }, SIMDI, 1000)).toEqual({ sonuc: 'tamam' });
    expect(await pinDogrula(depo, '1234', SIMDI)).toMatchObject({ sonuc: 'yanlis' });
    expect(await pinDogrula(depo, '5678', SIMDI)).toEqual({ sonuc: 'acik' });
  });

  it('PIN kipinde mevcut PIN doğrulanmadan WebAuthn kurulmaz', async () => {
    const depo = new BellekDepo();
    await pinKur(depo, '1234', 1000);
    const o = sahteWebAuthn();
    expect(await webauthnDegistir(depo, o, { pin: '9999' }, SIMDI)).toMatchObject({ sonuc: 'dogrulanamadi' });
    expect(o.olusturmalar).toHaveLength(0);
    expect(depo.kilit.yontem).toBe('pin');
    expect(await webauthnDegistir(depo, o, { pin: '1234' }, SIMDI)).toEqual({ sonuc: 'tamam' });
    expect(depo.kilit.yontem).toBe('webauthn');
  });

  it('WebAuthn kipinde PIN değişimi mevcut WebAuthn doğrulaması ister', async () => {
    const depo = new BellekDepo();
    await webauthnKur(depo, sahteWebAuthn());
    expect(await pinDegistir(depo, '5678', { pin: '5678' }, SIMDI, 1000)).toEqual({ sonuc: 'dogrulanamadi' });
    expect(await pinDegistir(depo, '5678', { webauthn: sahteWebAuthn({ al: async () => null }) }, SIMDI, 1000)).toEqual({ sonuc: 'dogrulanamadi' });
    expect(depo.kilit.yontem).toBe('webauthn');
    expect(await pinDegistir(depo, '5678', { webauthn: sahteWebAuthn() }, SIMDI, 1000)).toEqual({ sonuc: 'tamam' });
    expect(depo.kilit.yontem).toBe('pin');
  });

  it('kilit kurulu değilse doğrulama istenmez', async () => {
    const depo = new BellekDepo();
    expect(await pinDegistir(depo, '2468', {}, SIMDI, 1000)).toEqual({ sonuc: 'tamam' });
    expect(depo.kilit.yontem).toBe('pin');
  });
});

describe('kilit zamanlaması', () => {
  const pin = { yontem: 'pin', yanlis: 0, beklemeBitis: null } as const;
  it('kurulu değilse hiç sorulmaz', () => {
    expect(kilitGerekliMi({ yontem: 'yok', yanlis: 0, beklemeBitis: null }, SIMDI)).toBe(false);
  });

  it('sonAcilis yoksa kilit gerekir', () => {
    expect(kilitGerekliMi(pin, SIMDI)).toBe(true);
  });

  it('6 saat dolmadan sorulmaz, dolunca sorulur', () => {
    const k = { ...pin, sonAcilis: SIMDI };
    expect(kilitGerekliMi(k, SIMDI + KILIT_SURESI_MS - 1)).toBe(false);
    expect(kilitGerekliMi(k, SIMDI + KILIT_SURESI_MS)).toBe(true);
  });

  it('saat geri gittiyse güvenli tarafta kalır', () => {
    expect(kilitGerekliMi({ ...pin, sonAcilis: SIMDI }, SIMDI - 1)).toBe(true);
  });
});

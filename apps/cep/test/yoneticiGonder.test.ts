import { b64e, pkcs8IceAktar, TelYukSemasi, yoneticiOnayMetni, type TelYuk } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { pinKur, type WebAuthnOrtami } from '../src/cekirdek/kilit.js';
import { YoneticiGonderici } from '../src/cekirdek/yoneticiGonder.js';
import { ONCE, ornekIstek, vektor } from './yoneticiSahte.js';

async function kur(kilit: 'pin' | 'webauthn' | 'yok' = 'pin', saat = ONCE) {
  const depo = new BellekDepo();
  if (kilit === 'pin') await pinKur(depo, '4829', 1000);
  if (kilit === 'webauthn') depo.kilit = { yontem: 'webauthn', kimlikId: 'AQID', yanlis: 0, beklemeBitis: null };
  await depo.yoneticiAnahtariYaz(await pkcs8IceAktar(vektor.gizliPkcs8, 'Ed25519'));
  const giden: TelYuk[] = [];
  const g = new YoneticiGonderici({
    depo,
    saat: () => saat,
    gonder: async (yuk) => {
      giden.push(TelYukSemasi.parse(yuk));
      return yuk.islemId;
    },
  });
  return { depo, g, giden };
}

function webauthn(sonuc: unknown): WebAuthnOrtami {
  return { hostname: 'cep.ornek.test', platformVarMi: async () => true, olustur: async () => null, al: async () => sonuc };
}

describe('yönetici onayı', () => {
  it('onay metni protokol vektörüyle birebir; imza vektör imzası', async () => {
    const v = vektor.istek;
    expect(await yoneticiOnayMetni({ ...v })).toBe(vektor.onayMetni);
    const { g, giden } = await kur();
    const s = await g.onayla(ornekIstek(), { pin: '4829' });
    expect(s.sonuc).toBe('gonderildi');
    expect(giden).toHaveLength(1);
    expect(giden[0]).toMatchObject({ tur: 'yonetici.karar', istekId: v.istekId, karar: 'onayla', imza: vektor.imza });
    expect(b64e(await g.anahtar.imzala(vektor.onayMetni))).toBe(vektor.imza);
  });

  it('özet ekrandaki komuttan hesaplanır: farklı komut farklı imza', async () => {
    const { g, giden } = await kur();
    await g.onayla(ornekIstek({ komut: 'id -u' }), { pin: '4829' });
    expect(giden[0]).toMatchObject({ karar: 'onayla' });
    expect((giden[0] as { imza?: string }).imza).not.toBe(vektor.imza);
  });

  it('yanlış PIN ya da PIN yoksa gönderim yok', async () => {
    const { g, giden } = await kur();
    expect(await g.onayla(ornekIstek(), { pin: '0000' })).toMatchObject({ sonuc: 'dogrulanamadi', pin: { sonuc: 'yanlis' } });
    expect(await g.onayla(ornekIstek(), {})).toEqual({ sonuc: 'dogrulanamadi' });
    expect(giden).toEqual([]);
  });

  it('WebAuthn kipinde başarısız doğrulamada gönderim yok, başarılıda imzalı gider', async () => {
    const { g, giden } = await kur('webauthn');
    expect(await g.onayla(ornekIstek(), { webauthn: webauthn(null) })).toEqual({ sonuc: 'dogrulanamadi' });
    expect(await g.onayla(ornekIstek(), { pin: '4829' })).toEqual({ sonuc: 'dogrulanamadi' });
    expect(giden).toEqual([]);
    expect((await g.onayla(ornekIstek(), { webauthn: webauthn({}) })).sonuc).toBe('gonderildi');
    expect(giden).toHaveLength(1);
  });

  it('kilit kurulu değilse onay yok', async () => {
    const { g, giden } = await kur('yok');
    expect(await g.onayla(ornekIstek(), { pin: '4829' })).toEqual({ sonuc: 'kilit_yok' });
    expect(giden).toEqual([]);
  });

  it('süresi geçmiş, bitmiş ya da yasak karakterli istekte imza yok', async () => {
    const { g, giden, depo } = await kur('pin', vektor.istek.bitisMs);
    expect(await g.onayla(ornekIstek(), { pin: '4829' })).toEqual({ sonuc: 'gecersiz', neden: 'suresi_doldu' });
    const k2 = await kur();
    expect(await k2.g.onayla(ornekIstek({ sonuc: { durum: 'tamam' } }), { pin: '4829' })).toEqual({ sonuc: 'gecersiz', neden: 'bitmis' });
    expect(await k2.g.onayla(ornekIstek({ komut: 'rm\u200B -rf /x' }), { pin: '4829' })).toEqual({ sonuc: 'gecersiz', neden: 'komut' });
    expect(await k2.g.onayla(ornekIstek({ cwd: '/tmp\u2066' }), { pin: '4829' })).toEqual({ sonuc: 'gecersiz', neden: 'cwd' });
    expect([...giden, ...k2.giden]).toEqual([]);
    expect(depo.yoneticiAnahtari).not.toBeNull();
  });

  it('bitişi 150 sn\'den ileride (zaman bombası) ya da göreli cwd\'li istekte imza yok', async () => {
    const { g, giden } = await kur('pin', vektor.istek.bitisMs - 150_001);
    expect(await g.onayla(ornekIstek(), { pin: '4829' })).toEqual({ sonuc: 'gecersiz', neden: 'sure_uzun' });
    const k2 = await kur();
    expect(await k2.g.onayla(ornekIstek({ cwd: 'goreli' }), { pin: '4829' })).toEqual({ sonuc: 'gecersiz', neden: 'cwd' });
    expect([...giden, ...k2.giden]).toEqual([]);
  });

  it('anahtar yoksa onay gönderilmez ve anahtar üretilmez', async () => {
    const { g, giden, depo } = await kur();
    await depo.yoneticiAnahtariSil();
    expect(await g.onayla(ornekIstek(), { pin: '4829' })).toEqual({ sonuc: 'anahtar_yok' });
    expect(giden).toEqual([]);
    expect(depo.yoneticiAnahtari).toBeNull();
  });
});

describe('yönetici ret ve anahtar', () => {
  it('ret imzasız ve doğrulamasız gider', async () => {
    const { g, giden } = await kur();
    await g.reddet(ornekIstek());
    expect(giden).toEqual([expect.objectContaining({ tur: 'yonetici.karar', karar: 'reddet' })]);
    expect('imza' in giden[0]!).toBe(false);
  });

  it('anahtarGonder anahtar yoksa üretir, açık anahtarı yollar', async () => {
    const { g, giden, depo } = await kur();
    expect((await g.anahtarGonder()).length).toBe(22);
    expect(giden[0]).toMatchObject({ tur: 'yonetici.anahtar', acik: vektor.acik });
    await depo.yoneticiAnahtariSil();
    await g.anahtarGonder();
    const yeni = await depo.yoneticiAnahtariAl();
    expect(yeni?.gizli.extractable).toBe(false);
    expect(giden[1]).toMatchObject({ tur: 'yonetici.anahtar', acik: yeni?.acik });
  });
});

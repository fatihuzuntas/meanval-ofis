import { b64d, ed25519Dogrula, kimlikUret, parmakIzi, utf8 } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { cihazAnahtarlariUret } from '../src/cekirdek/anahtarlar.js';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { pinKur } from '../src/cekirdek/kilit.js';
import { YoneticiAnahtari, YoneticiAnahtariHatasi } from '../src/cekirdek/yoneticiAnahtari.js';

describe('yönetici anahtarı', () => {
  it('Ed25519 çıkarılamaz anahtar üretir, depoya yazar, ikinci çağrıda aynısını döner', async () => {
    const depo = new BellekDepo();
    const y = new YoneticiAnahtari(depo);
    expect(await y.varMi()).toBe(false);
    expect(await y.acikHam()).toBeNull();
    expect(await y.parmakIzi()).toBeNull();
    const a = await y.hazirla();
    expect(a.gizli.extractable).toBe(false);
    expect(a.gizli.algorithm.name).toBe('Ed25519');
    expect(a.gizli.usages).toEqual(['sign']);
    expect(depo.yoneticiAnahtari).toBe(a);
    expect(await y.hazirla()).toBe(a);
    const ham = await y.acikHam();
    expect(ham?.length).toBe(32);
    expect(await y.parmakIzi()).toBe(await parmakIzi(b64d(a.acik)));
  });

  it('imza açık anahtarla doğrulanır; anahtar yoksa imza yok', async () => {
    const depo = new BellekDepo();
    const y = new YoneticiAnahtari(depo);
    await expect(y.imzala('x')).rejects.toBeInstanceOf(YoneticiAnahtariHatasi);
    const a = await y.hazirla();
    const imza = await y.imzala('meanval');
    expect(imza.length).toBe(64);
    expect(await ed25519Dogrula(a.acik, imza, utf8('meanval'))).toBe(true);
  });

  it('Ed25519 yoksa açık hata verir, başka algoritmaya düşmez', async () => {
    const depo = new BellekDepo();
    const asil = crypto.subtle.generateKey.bind(crypto.subtle);
    const sahte = ((alg: AlgorithmIdentifier, ...kalan: unknown[]) => {
      if ((typeof alg === 'string' ? alg : alg.name) === 'Ed25519') return Promise.reject(new DOMException('desteklenmiyor', 'NotSupportedError'));
      return (asil as (...x: unknown[]) => Promise<unknown>)(alg, ...kalan);
    }) as typeof crypto.subtle.generateKey;
    crypto.subtle.generateKey = sahte;
    try {
      await expect(new YoneticiAnahtari(depo).hazirla()).rejects.toMatchObject({ kod: 'desteklenmiyor' });
      expect(depo.yoneticiAnahtari).toBeNull();
    } finally {
      crypto.subtle.generateKey = asil;
    }
  });

  it('yeniden eşlemede (eslemeyeGec) kilit gibi korunur, hepsiniSil ile silinir', async () => {
    const depo = new BellekDepo();
    await pinKur(depo, '4829', 1000);
    const y = new YoneticiAnahtari(depo);
    const a = await y.hazirla();
    await depo.eslemeyeGec({
      anahtarlar: await cihazAnahtarlariUret(),
      bilgi: { cihazId: kimlikUret(), eslemeId: kimlikUret(), macX: 'x', macE: 'e', roleUrl: 'https://r', durum: 'etkin', eslendi: 1 },
    });
    expect(await depo.yoneticiAnahtariAl()).toBe(a);
    expect(depo.kilit.yontem).toBe('pin');
    await depo.hepsiniSil();
    expect(await depo.yoneticiAnahtariAl()).toBeNull();
  });

  it('sil yalnız yönetici anahtarını siler', async () => {
    const depo = new BellekDepo();
    const y = new YoneticiAnahtari(depo);
    await y.hazirla();
    await y.sil();
    expect(await y.varMi()).toBe(false);
  });
});

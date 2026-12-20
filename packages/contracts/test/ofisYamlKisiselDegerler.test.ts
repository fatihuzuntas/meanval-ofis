// Koddan ofis.yaml'a taşınan kişisel değerler: `ofis.sahip`, `kurumlar.*.projeTohumlari`,
// `fiyat.kalibrasyonOnDolgu`; sahne sonucunda `sahip`, `sahne.amblem` RPC sözleşmesi.
import { describe, expect, it } from 'vitest';
import {
  FiyatKalibrasyonAlSonucuSemasi, MetodSemasi, OfisYamlSemasi, SAHNE_AMBLEM_EN_BUYUK, SahneAmblemParamsSemasi,
  SahneAmblemSonucuSemasi, sahneSunumu, SahneYerlesimSonucuSemasi, SONUC_SOZLESMELERI,
} from '../src/index.js';

const temel = {
  surum: 4,
  ofis: { ad: 'Test Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' }, 'ornek-kurum': { ad: 'Örnek Kurum' } },
};

function hataYollari(veri: unknown): string[] {
  const s = OfisYamlSemasi.safeParse(veri);
  return s.success ? [] : s.error.issues.map((i) => i.path.join('.'));
}

describe('ofis.yaml yeni isteğe bağlı anahtarlar', () => {
  it('yeni anahtarlar olmadan eski veri aynen geçerli', () => {
    expect(OfisYamlSemasi.parse(temel)).toStrictEqual(temel);
  });

  it('sahip, proje tohumları ve kalibrasyon ön dolgusu kabul edilir', () => {
    const veri = {
      ...temel,
      ofis: { ad: 'Test Ofis', sahip: { ad: 'Örnek Kişi' } },
      kurumlar: {
        ...temel.kurumlar,
        meanval: { ad: 'Meanval', projeTohumlari: ['acme-site'] },
        'ornek-kurum': { ad: 'Örnek Kurum', projeTohumlari: ['ornek-web', 'ornek-sso'] },
      },
      fiyat: { kalibrasyonOnDolgu: { paraBirimi: 'TRY', saatlikKurus: 150_000, yuvarlamaYonu: 'yukari' } },
    };
    expect(OfisYamlSemasi.parse(veri)).toStrictEqual(veri);
  });

  it('aynı proje iki kurumun tohumunda hata verir', () => {
    const veri = {
      ...temel,
      kurumlar: {
        ...temel.kurumlar,
        meanval: { ad: 'Meanval', projeTohumlari: ['acme-site'] },
        'ornek-kurum': { ad: 'Örnek Kurum', projeTohumlari: ['acme-site'] },
      },
    };
    const s = OfisYamlSemasi.safeParse(veri);
    expect(s.success).toBe(false);
    expect(s.error?.issues[0]?.message).toContain('birden fazla kurumda');
    expect(hataYollari(veri)).toEqual(['kurumlar.ornek-kurum.projeTohumlari.0']);
  });

  it('aynı kurumda yinelenen tohum ve geçersiz kimlik reddedilir', () => {
    expect(hataYollari({ ...temel, kurumlar: { ...temel.kurumlar, meanval: { ad: 'M', projeTohumlari: ['a', 'a'] } } }))
      .toEqual(['kurumlar.meanval.projeTohumlari.1']);
    expect(hataYollari({ ...temel, kurumlar: { ...temel.kurumlar, meanval: { ad: 'M', projeTohumlari: ['../x'] } } }))
      .toEqual(['kurumlar.meanval.projeTohumlari.0']);
  });

  it('boş sahip adı, bilinmeyen ön dolgu alanı ve ön dolgusuz fiyat bloğu reddedilir', () => {
    expect(hataYollari({ ...temel, ofis: { ad: 'T', sahip: { ad: '' } } })).toEqual(['ofis.sahip.ad']);
    expect(hataYollari({ ...temel, fiyat: { kalibrasyonOnDolgu: { tanimsiz: 1 } } })).toEqual(['fiyat.kalibrasyonOnDolgu']);
    expect(hataYollari({ ...temel, fiyat: { kalibrasyonOnDolgu: { saatlikKurus: -1 } } }))
      .toEqual(['fiyat.kalibrasyonOnDolgu.saatlikKurus']);
    expect(hataYollari({ ...temel, fiyat: {} })).toEqual(['fiyat.kalibrasyonOnDolgu']);
  });
});

describe('sahne sonucu sahip alanı', () => {
  const sonuc = {
    girdi: { kurumlar: [], odalar: [], calisanlar: [], projeler: [] },
    kayitModu: true, calisiyor: [], observedAt: 1,
  };
  const araclar = { tamTakma: () => undefined, opak: (_t: string, g: string) => `opak-${g}` };

  it('sahip isteğe bağlıdır', () => {
    expect(SahneYerlesimSonucuSemasi.parse({ ...sonuc, kayitModu: false, sahip: { ad: 'Örnek Kişi' } }).sahip?.ad)
      .toBe('Örnek Kişi');
  });

  it('kayıt modu sunumu sahip taşıyan gövdeyi reddeder (fail-closed)', () => {
    expect(sahneSunumu(sonuc, araclar).sahip).toBeUndefined();
    expect(() => sahneSunumu({ ...sonuc, sahip: { ad: 'Örnek Kişi' } }, araclar)).toThrow();
  });
});

describe('sahne.amblem sözleşmesi', () => {
  it('metot listede, sonuç ad taşımaz ve mod geçişinde reddedilir', () => {
    expect(MetodSemasi.safeParse('sahne.amblem').success).toBe(true);
    expect(SONUC_SOZLESMELERI['sahne.amblem']).toMatchObject({ adIcermez: true, modGecisindeRet: true });
  });

  it('anahtar yol geçişine izin vermez', () => {
    expect(SahneAmblemParamsSemasi.safeParse({ anahtar: 'ornek-kurum' }).success).toBe(true);
    for (const anahtar of ['../ofis', 'a/b', 'A', '', 'x.png', 'a'.repeat(33)]) {
      expect(SahneAmblemParamsSemasi.safeParse({ anahtar }).success).toBe(false);
    }
  });

  it('png base64 ya da null; sınır üstü reddedilir', () => {
    expect(SahneAmblemSonucuSemasi.parse({ png: null })).toEqual({ png: null });
    expect(SahneAmblemSonucuSemasi.safeParse({ png: 'iVBORw0KGgo=' }).success).toBe(true);
    expect(SahneAmblemSonucuSemasi.safeParse({ png: 'gecersiz base64!' }).success).toBe(false);
    const buyuk = Buffer.alloc(SAHNE_AMBLEM_EN_BUYUK + 3).toString('base64');
    expect(SahneAmblemSonucuSemasi.safeParse({ png: buyuk }).success).toBe(false);
  });
});

describe('fiyat.kalibrasyonAl ön dolgu', () => {
  it('onDolgu isteğe bağlı taslaktır', () => {
    expect(FiyatKalibrasyonAlSonucuSemasi.safeParse({ girdi: null }).success).toBe(true);
    expect(FiyatKalibrasyonAlSonucuSemasi.safeParse({ girdi: null, onDolgu: { saatlikKurus: 100 } }).success).toBe(true);
    expect(FiyatKalibrasyonAlSonucuSemasi.safeParse({ girdi: null, onDolgu: { bilinmeyen: 1 } }).success).toBe(false);
  });
});

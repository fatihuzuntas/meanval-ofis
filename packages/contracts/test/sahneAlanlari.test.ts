import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, SahneYerlesimGirdisiSemasi } from '../src/index.js';

const eskiYaml = {
  surum: 4,
  ofis: { ad: 'Test Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  odalar: [{ id: 'ofis', ad: 'Ofis', kurum: 'meanval' }],
};

describe('YAML v4 sahne alanları', () => {
  it('alanlar verilmediğinde eski veriyi olduğu gibi kabul eder', () => {
    expect(OfisYamlSemasi.parse(eskiYaml)).toStrictEqual(eskiYaml);
  });

  it('kurumsuz ortak proje odasını ve kuruma bağlı standart odayı kabul eder', () => {
    const veri = {
      ...eskiYaml,
      kurumlar: {
        meanval: { ad: 'Meanval', prestijli: true, amblem: 'meanval' },
        kisisel: { ad: 'Kişisel', prestijli: false },
      },
      odalar: [
        { id: 'ofis', ad: 'Ofis', kurum: 'meanval', tur: 'standart' },
        { id: 'proje', ad: 'Proje Odası', tur: 'ortak-proje' },
      ],
    };
    expect(OfisYamlSemasi.parse(veri)).toStrictEqual(veri);
  });

  it('kuruma bağlı ortak proje odasını ve prestijli kişisel kurumu ilgili alanlarda reddeder', () => {
    const sonuc = OfisYamlSemasi.safeParse({
      ...eskiYaml,
      kurumlar: { ...eskiYaml.kurumlar, kisisel: { ad: 'Kişisel', prestijli: true } },
      odalar: [{ id: 'proje', ad: 'Proje Odası', kurum: 'meanval', tur: 'ortak-proje' }],
    });
    expect(sonuc.error?.issues.map((hata) => hata.path)).toEqual([
      ['kurumlar', 'kisisel', 'prestijli'], ['odalar', 0, 'kurum'],
    ]);
  });

  it.each(['ark', 'selvi', 'atlas', 'meanval', 'a', 'a'.repeat(32)])('%j amblem anahtarını kabul eder', (amblem) => {
    const veri = OfisYamlSemasi.parse({
      ...eskiYaml, kurumlar: { ...eskiYaml.kurumlar, meanval: { ad: 'Meanval', amblem } },
    });
    expect(veri.kurumlar.meanval?.amblem).toBe(amblem);
  });

  it.each(['', 'ARK', '../ark', 'varlik/ark', 'ark.webp', 'ark_2', 'ark\n', 'a'.repeat(33)])(
    '%j amblem anahtarını reddeder', (amblem) => {
      const sonuc = OfisYamlSemasi.safeParse({
        ...eskiYaml, kurumlar: { ...eskiYaml.kurumlar, meanval: { ad: 'Meanval', amblem } },
      });
      expect(sonuc.error?.issues[0]?.path).toEqual(['kurumlar', 'meanval', 'amblem']);
    },
  );
});

describe('Sahne yerleşim girdisi', () => {
  const girdi = {
    kurumlar: [{ id: 'meanval', ad: 'Meanval', prestijli: true, amblem: 'meanval' }],
    odalar: [{ id: 'proje', ad: 'Proje Odası', tur: 'ortak-proje' }],
    calisanlar: [],
    projeler: [],
  };

  it('isteğe bağlı kurum ve oda alanlarını kabul eder', () => {
    expect(SahneYerlesimGirdisiSemasi.parse(girdi)).toStrictEqual(girdi);
    const eskiGirdi = { ...girdi, kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: eskiYaml.odalar };
    expect(SahneYerlesimGirdisiSemasi.parse(eskiGirdi)).toStrictEqual(eskiGirdi);
  });

  it('geçersiz alan değerlerini reddeder', () => {
    const sonuc = SahneYerlesimGirdisiSemasi.safeParse({
      ...girdi,
      kurumlar: [{ ...girdi.kurumlar[0], prestijli: 'true', amblem: 'varlik/meanval' }],
      odalar: [{ ...girdi.odalar[0], tur: 'bilinmeyen' }],
    });
    expect(sonuc.error?.issues.map((hata) => hata.path)).toEqual([
      ['kurumlar', 0, 'prestijli'], ['kurumlar', 0, 'amblem'], ['odalar', 0, 'tur'],
    ]);
  });
});

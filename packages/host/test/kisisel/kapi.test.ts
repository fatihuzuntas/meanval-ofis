import { CIKIS_MATRISI, type Cikis, type GizlilikSinifi } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { CikisEngellendi, cikisKapisi } from '../../src/kisisel/kapi.js';

const SINIFLAR = ['is', 'ozel', 'finans', 'saglik'] as const satisfies readonly GizlilikSinifi[];
const CIKISLAR = ['aiPrompt', 'telegram', 'macBildirim', 'log', 'panel', 'kayitModuPanel'] as const satisfies readonly Cikis[];

it('contracts matrisinin kararını tüm sınıf ve çıkışlarda uygular', () => {
  const deger = { metin: 'örnek alan' };
  for (const sinif of SINIFLAR) {
    for (const cikis of CIKISLAR) {
      const gecir = () => cikisKapisi(sinif, cikis, deger);
      if (CIKIS_MATRISI[sinif][cikis]) expect(gecir()).toBe(deger);
      else expect(gecir).toThrow(CikisEngellendi);
    }
  }
});

it('iç içe ve döngüsel yüklerde yasak veya geçersiz sınıfları reddeder', () => {
  const yuk: { liste: unknown[]; dongu?: unknown } = { liste: [{ sinif: 'saglik', deger: 'ilaç' }] };
  yuk.dongu = yuk;
  expect(() => cikisKapisi('is', 'telegram', yuk)).toThrow(CikisEngellendi);
  expect(cikisKapisi('is', 'panel', yuk)).toBe(yuk);
  expect(() => cikisKapisi('is', 'panel', { sinif: 'bilinmeyen' })).toThrow(CikisEngellendi);
});

it('kişisel ham alanları outbox ve raw çıkışlarında reddeder', () => {
  for (const cikis of ['outbox', 'raw'] as const) {
    expect(cikisKapisi('is', cikis, 'iş alanı')).toBe('iş alanı');
    for (const sinif of ['ozel', 'finans', 'saglik'] as const) {
      expect(() => cikisKapisi(sinif, cikis, 'kişisel alan')).toThrow(CikisEngellendi);
    }
  }
});

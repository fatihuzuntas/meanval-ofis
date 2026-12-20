// Seçici kurumları: ofis.yaml sırası ve rengi, ekler sona, tohum liste yedeği.
import { expect, it } from 'vitest';
import { kurumListesi, secimKimlikleri, TUMU } from '../../src/renderer/ortak/kurumlar.js';

it('yaml verilmeyince tohum liste (meanval, kisisel) + ekler gri renkle sona eklenir', () => {
  const l = kurumListesi(new Map([['ornek', 'Örnek']]));
  expect(l.map((k) => k.id)).toEqual(['meanval', 'kisisel', 'ornek']);
  expect(l[2]).toMatchObject({ ad: 'Örnek', renk: '#8a8f98' });
});

it('yaml kurumları kendi sırası ve rengiyle gelir; ekler yalnız listede olmayanı sona ekler', () => {
  const l = kurumListesi(
    new Map([['beta', 'Beta (ek)'], ['gamma', 'Gamma']]),
    [{ id: 'kisisel', ad: 'Kişisel', renk: '#111111' }, { id: 'beta', ad: 'Beta', renk: '#222222' }, { id: 'meanval', ad: 'Meanval' }],
  );
  expect(l.map((k) => k.id)).toEqual(['kisisel', 'beta', 'meanval', 'gamma']);
  expect(l[0]?.renk).toBe('#111111');
  expect(l[1]).toMatchObject({ ad: 'Beta', renk: '#222222' });
  // Renksiz yaml kurumu: tohum rengi (meanval) ya da nötr gri.
  expect(l[2]?.renk).toBe('#2F80ED');
  expect(kurumListesi(new Map(), [{ id: 'yeni', ad: 'Yeni' }])[0]?.renk).toBe('#8a8f98');
  expect(secimKimlikleri(l)).toEqual([TUMU, 'kisisel', 'beta', 'meanval', 'gamma']);
});

it('boş yaml listesi tohum listeye düşer', () => {
  expect(kurumListesi(new Map(), []).map((k) => k.id)).toEqual(['meanval', 'kisisel']);
});

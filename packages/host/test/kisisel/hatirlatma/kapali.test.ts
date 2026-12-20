// P3: ilaç modülü kapalıyken liste `ilac_kapali` verir (panel formu gizler); özet ilaç bloğu taşımaz.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { kur } from './kurulum.js';

let k: ReturnType<typeof kur>;
beforeEach(() => { k = kur(); });
afterEach(() => { k.kapat(); });

it('ilaç kapalıyken liste ilac_kapali hatası verir, özet boş döner', async () => {
  expect(k.ortam.servis.liste()).toMatchObject({ planlar: [] });
  k.ayar.etkin = false;
  expect(() => k.ortam.servis.liste()).toThrow(expect.objectContaining({ kod: 'ilac_kapali' }));
  expect(await k.ortam.servis.ozet()).toEqual({});
});

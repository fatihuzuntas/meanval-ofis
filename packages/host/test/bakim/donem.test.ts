import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { donemIndeksi, donemSinirlari, mevcutDonem, yilEkle } from '../../src/bakim/donem.js';

const Taban = { kok: z.iso.date(), k: z.int() };
const tablo = z.object({
  yil_ekle: z.array(z.object({ ...Taban, gun: z.iso.date() })),
  donemler: z.array(z.object({ ...Taban, baslangic: z.iso.date(), bitis: z.iso.date() })),
  mevcut_donem: z.array(z.object({ ...Taban, bugun: z.iso.date() })),
  donem_indeksi: z.array(z.object({ ...Taban, gun: z.iso.date(), k: z.int().nullable() })),
}).parse(JSON.parse(readFileSync(new URL('./fixtures/donem-tablosu.json', import.meta.url), 'utf8')));

describe('ortak bakım dönemi tablosu', () => {
  it.each(tablo.yil_ekle)('$kok + $k → $gun', ({ kok, k, gun }) => expect(yilEkle(kok, k)).toBe(gun));
  it.each(tablo.donemler)('$kok dönem $k', ({ kok, k, baslangic, bitis }) =>
    expect(donemSinirlari(kok, k)).toEqual({ k, baslangic, bitis }));
  it.each(tablo.mevcut_donem)('$kok / $bugun → $k', ({ kok, bugun, k }) => expect(mevcutDonem(kok, bugun)).toBe(k));
  it.each(tablo.donem_indeksi)('$kok / $gun sınır $k', ({ kok, gun, k }) => expect(donemIndeksi(kok, gun)).toBe(k));
});

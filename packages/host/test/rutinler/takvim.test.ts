import { expect, it } from 'vitest';
import { kacanTetikler, rutinSonraki } from '../../src/rutinler/takvim.js';

const utc = (z: string) => Date.parse(`${z}Z`);

it('günlük: İstanbul saatine göre kesin sonraki', () => {
  const r = { her: 'gun', saat: '09:00' } as const;
  expect(rutinSonraki(r, utc('2026-11-22T05:59:59'))).toBe(utc('2026-11-22T06:00:00'));
  expect(rutinSonraki(r, utc('2026-11-22T06:00:00'))).toBe(utc('2026-11-23T06:00:00'));
});

it('haftalık: gün adı (0=Pazar, varsayılan Pazartesi); aylık: kısa ayda son güne iner', () => {
  // 2026-11-22 Pazar
  expect(rutinSonraki({ her: 'hafta', saat: '10:30' }, utc('2026-11-22T00:00:00'))).toBe(utc('2026-11-23T07:30:00'));
  expect(rutinSonraki({ her: 'hafta', saat: '10:30', gunu: 0 }, utc('2026-11-22T08:00:00'))).toBe(utc('2026-11-29T07:30:00'));
  expect(rutinSonraki({ her: 'ay', saat: '09:00', gunu: 31 }, utc('2027-02-01T00:00:00'))).toBe(utc('2027-02-28T06:00:00'));
  expect(rutinSonraki({ her: 'ay', saat: '09:00' }, utc('2026-11-22T00:00:00'))).toBe(utc('2026-12-01T06:00:00'));
});

it('kaçan tetikler (sonra, simdi] aralığında artan sırada', () => {
  const r = { her: 'gun', saat: '09:00' } as const;
  const t = kacanTetikler(r, utc('2026-11-22T06:00:00'), utc('2026-11-25T07:00:00'));
  expect(t).toEqual([utc('2026-11-23T06:00:00'), utc('2026-11-24T06:00:00'), utc('2026-11-25T06:00:00')]);
  expect(kacanTetikler(r, utc('2026-11-25T06:00:00'), utc('2026-11-25T06:00:00'))).toEqual([]);
});

it('aralikGun: ardışık tetikler tam N gün arayla; sonraki aynı ızgarada', () => {
  const r = { her: 'gun', saat: '09:00', aralikGun: 3 } as const;
  const t = kacanTetikler(r, utc('2026-11-01T00:00:00'), utc('2026-11-30T00:00:00'));
  expect(t.length).toBeGreaterThanOrEqual(9);
  for (let i = 1; i < t.length; i += 1) expect((t[i] ?? 0) - (t[i - 1] ?? 0)).toBe(3 * 86_400_000);
  const son = t[t.length - 1] ?? 0;
  expect(rutinSonraki(r, son)).toBe(son + 3 * 86_400_000);
  expect(rutinSonraki(r, son - 1)).toBe(son);
});

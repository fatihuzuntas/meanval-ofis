import { describe, expect, it } from 'vitest';
import { goreceTarih, gunEkle, istanbulGunu, metinTarihleri, vadeGecmisMi } from '../../src/intake/tarih.js';

const PAZAR = Date.parse('2026-11-22T12:00:00Z');
const PAZAR_GECE_UTC = Date.parse('2026-11-22T22:30:00Z'); // İstanbul: pazartesi 01:30

describe('Europe/Istanbul tarihleri', () => {
  it('istanbulGunu UTC gününden farklı olabilir (bir gün kayması)', () => {
    expect(new Date(PAZAR_GECE_UTC).toISOString().slice(0, 10)).toBe('2026-11-22');
    expect(istanbulGunu(PAZAR_GECE_UTC)).toBe('2026-11-23');
    expect(istanbulGunu(PAZAR)).toBe('2026-11-22');
  });

  it('"önümüzdeki pazartesi" İstanbul bugününe göre mutlak tarihe çevrilir', () => {
    expect(goreceTarih('önümüzdeki pazartesi', PAZAR)).toBe('2026-11-23');
    // UTC'de hâlâ pazar olan an İstanbul'da pazartesidir: bugün pazartesi ise bir sonraki pazartesi 7 gün sonradır.
    expect(goreceTarih('önümüzdeki pazartesi', PAZAR_GECE_UTC)).toBe('2026-11-30');
    expect(goreceTarih('Önümüzdeki Cumartesi', PAZAR)).toBe('2026-11-28');
    expect(goreceTarih('önümüzdeki pazar', PAZAR)).toBe('2026-11-29');
  });

  it('yarın, haftaya, N gün/hafta sonra', () => {
    expect(goreceTarih('yarın', PAZAR_GECE_UTC)).toBe('2026-11-24');
    expect(goreceTarih('haftaya salı', PAZAR)).toBe('2026-11-24');
    expect(goreceTarih('haftaya pazar', PAZAR)).toBe('2026-11-29');
    expect(goreceTarih('haftaya pazartesi', PAZAR)).toBe('2026-11-23');
    expect(goreceTarih('2 hafta sonra', PAZAR)).toBe('2026-12-06');
    expect(goreceTarih('10 gün sonra', PAZAR)).toBe('2026-12-02');
    expect(goreceTarih('bilinmeyen ifade', PAZAR)).toBeUndefined();
  });

  it('vade tarih-only: İstanbul gün başlangıcına göre karşılaştırılır', () => {
    expect(vadeGecmisMi('2026-11-22', PAZAR_GECE_UTC)).toBe(true); // İstanbul'da bugün 23
    expect(vadeGecmisMi('2026-11-23', PAZAR_GECE_UTC)).toBe(false);
    expect(gunEkle('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('metinTarihleri ISO, gg.aa.yyyy, "15 aralık" ve göreli ifadeleri bulur', () => {
    const t = metinTarihleri('Başlangıç 2026-12-01, vade 15.01.2027, teslim 20 aralık ve önümüzdeki pazartesi', PAZAR);
    expect([...t].sort()).toEqual(['2026-11-23', '2026-12-01', '2026-12-20', '2027-01-15']);
    expect(metinTarihleri('3 ocak', PAZAR).has('2027-01-03')).toBe(true);
  });
});

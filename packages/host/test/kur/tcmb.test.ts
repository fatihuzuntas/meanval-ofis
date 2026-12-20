import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kurE4Coz, TCMB_KOKU, tcmbAdresi, tcmbCoz } from '../../src/kur/tcmb.js';

const GERCEK = readFileSync(new URL('./fixtures/tcmb-ornek.xml', import.meta.url), 'utf8');

describe('TCMB bülteni', () => {
  it('gerçek yanıttan gün ile USD ve EUR satış kurunu 10^4 ölçekte okur', () => {
    const b = tcmbCoz(GERCEK);
    expect(b?.gun).toBe('2026-11-25');
    expect(b?.kurlar.get('USD')).toBe(506441);
    expect(b?.kurlar.get('EUR')).toBeGreaterThan(500000);
    expect([...(b?.kurlar.keys() ?? [])].sort()).toEqual(['EUR', 'USD']);
  });

  it('arşiv adresi günden kurulur, kök sabit', () => {
    expect(tcmbAdresi('2026-11-20')).toBe(`${TCMB_KOKU}202611/20112026.xml`);
    expect(() => tcmbAdresi('20.11.2026')).toThrow(RangeError);
  });

  it('bozuk XML, eksik tarih ve geçersiz gün null', () => {
    expect(tcmbCoz('<html>bakım</html>')).toBeNull();
    expect(tcmbCoz(GERCEK.slice(0, 300))).toBeNull();
    expect(tcmbCoz(GERCEK.replace('Tarih="25.11.2026"', 'Tarih="31.02.2026"'))).toBeNull();
    expect(tcmbCoz(GERCEK.replace(/<ForexSelling>[^<]*<\/ForexSelling>/g, '<ForexSelling></ForexSelling>'))).toBeNull();
  });

  it('birimi 1 olmayan para reddedilir', () => {
    const usd100 = GERCEK.replace(/(Kod="USD"[\s\S]*?<Unit>)1(<\/Unit>)/, '$1100$2');
    const b = tcmbCoz(usd100);
    expect(b?.kurlar.has('USD')).toBe(false);
    expect(b?.kurlar.has('EUR')).toBe(true);
  });

  it('kur dizgesi kayan noktasız çevrilir; beş ondalık ve sınır dışı null', () => {
    expect(kurE4Coz('50.6286')).toBe(506286);
    expect(kurE4Coz('43.5')).toBe(435000);
    expect(kurE4Coz('1')).toBe(10000);
    expect(kurE4Coz('50.62861')).toBeNull();
    expect(kurE4Coz('0.9999')).toBeNull();
    expect(kurE4Coz('-1.0')).toBeNull();
  });
});

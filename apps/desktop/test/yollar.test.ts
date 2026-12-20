// Eşlik testi: main'in yol hesabı host'unkiyle (packages/host/src/yollar.ts) aynı.
import { describe, expect, it } from 'vitest';
import { yollariBelirle } from '@ofis/host';
import { istemciYollari } from '../src/main/yollar.js';

describe('istemci yolları host ile aynı', () => {
  const durumlar = [
    { ev: '/Users/k' },
    { ev: '/Users/k', gelistirme: true },
    { ev: '/Users/k', ortam: { OFIS_VERI_DIZINI: '/tmp/ofis-x' } },
    { ev: '/Users/k', ortam: { OFIS_VERI_DIZINI: '' } },
    { ev: '/Users/k', veri: '/a/b', ortam: { OFIS_VERI_DIZINI: '/c' } },
    { ev: '/Users/k', veri: `/${'u'.repeat(120)}`, uid: 501 },
    { ev: '/Users/k', veri: `/${'u'.repeat(120)}`, uid: 501, geciciDizin: '/private/tmp' },
  ];
  for (const sec of durumlar) {
    it(JSON.stringify(sec).slice(0, 80), () => {
      const ortam = sec.ortam ?? {};
      const host = yollariBelirle({ ...sec, ortam });
      const istemci = istemciYollari({ ...sec, ortam });
      expect(istemci).toMatchObject({
        veri: host.veri,
        hostSock: host.hostSock,
        soketDizini: host.soketDizini,
        hostToken: host.hostToken,
        runtime: host.runtime,
        loglar: host.loglar,
      });
    });
  }

  it('geliştirme veri dizini üretiminkinden ayrı', () => {
    expect(istemciYollari({ ev: '/e', ortam: {}, gelistirme: true }).veri).not.toBe(istemciYollari({ ev: '/e', ortam: {} }).veri);
  });
});

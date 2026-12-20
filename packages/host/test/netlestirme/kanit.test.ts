import { describe, expect, it } from 'vitest';
import type { NetlestirmeUyeKaniti } from '@ofis/contracts';
import { kanitOzetiHesapla, kararliJson } from '../../src/netlestirme/kanit.js';

const temel = (): NetlestirmeUyeKaniti => ({
  etiket: 'ornek.com',
  repo: 'acme/web',
  fqdnler: ['www.ornek.com', 'ornek.com'],
  yerelYol: '/projeler/ornek',
  panelId: 'p1',
  uygulamaUuid: 'u1',
  canli: true,
  bitisGun: '2027-03-01',
  bitisKaynagi: 'rdap',
  bitisDogrulamaAt: 1_700_000_000_000,
  kayitSirketi: 'IHS',
  aKayitlari: ['203.0.113.1'],
  musteriId: null,
  projeId: 'ornek',
  kurumId: 'meanval',
  ortakRepo: false,
  worktreeMi: false,
});

describe('netleştirme kanıt özeti', () => {
  it('zaman alanları (gözlem anı, bitiş günü, etiket, IP) değişince özet değişmez', () => {
    const a = kanitOzetiHesapla({ anahtar: 'fqdn:ornek.com', tur: 'fqdn', kanit: temel(), eslesmeler: ['coolify:p1:u1'] });
    const b = kanitOzetiHesapla({
      anahtar: 'fqdn:ornek.com', tur: 'fqdn',
      kanit: {
        ...temel(),
        etiket: 'Başka Etiket',
        bitisGun: '2028-03-01',
        bitisDogrulamaAt: 1_900_000_000_000,
        aKayitlari: ['203.0.113.99'],
        fqdnler: ['ornek.com', 'www.ornek.com'], // farklı sıra, aynı küme
      },
      eslesmeler: ['coolify:p1:u1'],
    });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('kalıcı olgu (kayıt şirketi, repo, Coolify eşleşmesi) değişince özet değişir', () => {
    const a = kanitOzetiHesapla({ anahtar: 'fqdn:ornek.com', tur: 'fqdn', kanit: temel(), eslesmeler: ['coolify:p1:u1'] });
    const b = kanitOzetiHesapla({
      anahtar: 'fqdn:ornek.com', tur: 'fqdn',
      kanit: { ...temel(), kayitSirketi: 'Natro' },
      eslesmeler: ['coolify:p1:u1'],
    });
    const c = kanitOzetiHesapla({
      anahtar: 'fqdn:ornek.com', tur: 'fqdn',
      kanit: temel(),
      eslesmeler: ['coolify:p1:u1', 'repo:acme/web'],
    });
    expect(b).not.toBe(a);
    expect(c).not.toBe(a);
  });

  it('kararliJson anahtar sırasından bağımsızdır', () => {
    expect(kararliJson({ b: 1, a: { y: 2, x: 3 } })).toBe(kararliJson({ a: { x: 3, y: 2 }, b: 1 }));
  });
});

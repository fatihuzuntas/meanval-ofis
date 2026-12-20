import { describe, expect, it } from 'vitest';
import { kumePuaniHesapla, siraKarsilastir, uyePuaniHesapla } from '../../src/netlestirme/puan.js';

describe('netleştirme sıra puanı', () => {
  it('öncelik merdivenini uygular: ≤60 gün > canlı > Showcase eksik > ortak repo > yalnız GitHub', () => {
    const bitis10 = uyePuaniHesapla({ kalanGun: 10, canli: false, showcaseEksik: false, ortakRepo: false });
    const bitis60 = uyePuaniHesapla({ kalanGun: 60, canli: false, showcaseEksik: false, ortakRepo: false });
    const bitis61 = uyePuaniHesapla({ kalanGun: 61, canli: false, showcaseEksik: false, ortakRepo: false });
    const canli = uyePuaniHesapla({ kalanGun: null, canli: true, showcaseEksik: false, ortakRepo: false });
    const eksik = uyePuaniHesapla({ kalanGun: null, canli: false, showcaseEksik: true, ortakRepo: false });
    const ortak = uyePuaniHesapla({ kalanGun: null, canli: false, showcaseEksik: false, ortakRepo: true });
    const tek = uyePuaniHesapla({ kalanGun: null, canli: false, showcaseEksik: false, ortakRepo: false });

    expect(bitis10).toBe(1050);
    expect(bitis60).toBe(1000);
    expect(bitis61).toBe(200);
    expect(canli).toBe(800);
    expect(eksik).toBe(600);
    expect(ortak).toBe(400);
    expect(tek).toBe(200);
    expect(bitis10).toBeGreaterThan(bitis60);
    expect(bitis60).toBeGreaterThan(canli);
    expect(canli).toBeGreaterThan(eksik);
    expect(eksik).toBeGreaterThan(ortak);
    expect(ortak).toBeGreaterThan(tek);
  });

  it('küme puanı üyelerin en yükseğidir; eşitlikte anahtar alfabetik sıralanır', () => {
    expect(kumePuaniHesapla([200, 800, 400])).toBe(800);
    const liste = [
      { siraPuani: 400, anahtar: 'repo:z/a' },
      { siraPuani: 800, anahtar: 'fqdn:b.com' },
      { siraPuani: 400, anahtar: 'repo:a/b' },
    ].sort(siraKarsilastir);
    expect(liste.map((x) => x.anahtar)).toEqual(['fqdn:b.com', 'repo:a/b', 'repo:z/a']);
  });
});

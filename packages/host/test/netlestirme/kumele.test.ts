import { describe, expect, it } from 'vitest';
import { kumele, type KumeleGirdisi } from '../../src/netlestirme/kumele.js';

const bos = (): KumeleGirdisi => ({
  repolar: [], coolify: [], kesif: [], klasorler: [], hizmetler: [], baglar: [], etkin: null, bugun: '2026-11-25',
});

describe('netleştirme kümeleme', () => {
  it('iki repo / tek iş: aynı kayıtlı alan altındaki iki uygulama ve repoları tek kümede birleşir', () => {
    const cikti = kumele({
      ...bos(),
      repolar: [
        { normalizedFullName: 'acme/web', owner: 'acme', roles: ['owner'], localPath: null },
        { normalizedFullName: 'acme/api', owner: 'acme', roles: ['owner'], localPath: null },
      ],
      coolify: [
        { panelId: 'p1', uuid: 'u1', ad: 'web', fqdnler: ['www.acme.com'], repo: 'acme/web', canli: true },
        { panelId: 'p1', uuid: 'u2', ad: 'api', fqdnler: ['api.acme.com'], repo: 'acme/api', canli: true },
      ],
    });
    expect(cikti.kumeler).toHaveLength(1);
    expect(cikti.kumeler[0]?.uyeler.map((u) => u.anahtar)).toEqual([
      'coolify:p1:u1', 'coolify:p1:u2', 'fqdn:acme.com', 'repo:acme/api', 'repo:acme/web',
    ]);
    expect(cikti.kumeler[0]?.kume).toBe('coolify:p1:u1');
  });

  it('tek IP / iki müşteri: paylaşılan IP asla birleştirmez, iki küme kalır ve ilgiliOlabilir listelenir', () => {
    const M1 = '11111111-1111-4111-8111-111111111111';
    const M2 = '22222222-2222-4222-8222-222222222222';
    const cikti = kumele({
      ...bos(),
      kesif: [
        { alan: 'alfa.com', fqdnler: ['alfa.com'], bitisGun: '2027-05-01', bitisKaynagi: 'rdap', bitisDogrulamaAt: 10, kayitSirketi: null, aKayitlari: ['203.0.113.10'], cname: null },
        { alan: 'beta.com', fqdnler: ['beta.com'], bitisGun: '2027-06-01', bitisKaynagi: 'rdap', bitisDogrulamaAt: 10, kayitSirketi: null, aKayitlari: ['203.0.113.10'], cname: null },
      ],
      hizmetler: [
        { id: '33333333-3333-4333-8333-333333333333', musteriId: M1, tur: 'alan_adi', tanimlayici: 'alfa.com', donemBitis: '2027-05-01', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', aktif: true },
        { id: '44444444-4444-4444-8444-444444444444', musteriId: M2, tur: 'alan_adi', tanimlayici: 'beta.com', donemBitis: '2027-06-01', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', aktif: true },
      ],
    });
    expect(cikti.kumeler).toHaveLength(2);
    expect(cikti.kumeler.map((k) => k.kume).sort()).toEqual(['fqdn:alfa.com', 'fqdn:beta.com']);
    const alfa = cikti.kumeler.find((k) => k.kume === 'fqdn:alfa.com');
    expect(alfa?.ilgiliOlabilir).toEqual([
      { kume: 'fqdn:beta.com', anahtar: 'fqdn:beta.com', tur: 'fqdn', neden: 'paylasilan_ip', etiket: 'beta.com' },
    ]);
  });

  it('ad benzerliği birleştirmez, yalnız ilgiliOlabilir listesine girer', () => {
    const cikti = kumele({
      ...bos(),
      repolar: [{ normalizedFullName: 'kullanici/kuzey', owner: 'kullanici', roles: ['owner'], localPath: null }],
      kesif: [{ alan: 'kuzey.com', fqdnler: ['kuzey.com'], bitisGun: null, bitisKaynagi: null, bitisDogrulamaAt: null, kayitSirketi: null, aKayitlari: [], cname: null }],
    });
    expect(cikti.kumeler).toHaveLength(2);
    const repo = cikti.kumeler.find((k) => k.kume === 'repo:kullanici/kuzey');
    expect(repo?.ilgiliOlabilir).toEqual([
      { kume: 'fqdn:kuzey.com', anahtar: 'fqdn:kuzey.com', tur: 'fqdn', neden: 'ad_benzerligi', etiket: 'kuzey.com' },
    ]);
  });

  it('worktree klasörü ana repo ve ana klasörle tek kümede gruplanır', () => {
    const cikti = kumele({
      ...bos(),
      klasorler: [
        { yol: '/projeler/uygulama', ad: 'uygulama', originRepo: 'kullanici/uygulama', worktreeMi: false, anaKlasorYolu: null },
        { yol: '/projeler/uygulama-wt', ad: 'uygulama-wt', originRepo: 'kullanici/uygulama', worktreeMi: true, anaKlasorYolu: '/projeler/uygulama' },
      ],
    });
    expect(cikti.kumeler).toHaveLength(1);
    expect(cikti.kumeler[0]?.uyeler.map((u) => u.anahtar)).toEqual([
      'klasor:/projeler/uygulama', 'klasor:/projeler/uygulama-wt', 'repo:kullanici/uygulama',
    ]);
    expect(cikti.kumeler[0]?.uyeler.find((u) => u.anahtar === 'klasor:/projeler/uygulama-wt')?.kanit.worktreeMi).toBe(true);
  });

  it('ofis.yaml projesi yol, canlı URL ve Coolify uygulamasını birleştirir', () => {
    const cikti = kumele({
      ...bos(),
      coolify: [{ panelId: 'p1', uuid: 'u9', ad: 'vitrin', fqdnler: [], repo: null, canli: true }],
      etkin: {
        surum: 4,
        ofis: { ad: 'Ofis' },
        kurumlar: { meanval: { ad: 'Meanval' } },
        projeler: {
          vitrin: {
            kurum: 'meanval', yol: '/projeler/vitrin',
            canli: { url: 'https://vitrin.com.tr', coolify: { panel: 'p1', uuid: 'u9' } },
          },
        },
      },
    });
    expect(cikti.kumeler).toHaveLength(1);
    expect(cikti.kumeler[0]?.uyeler.map((u) => u.anahtar)).toEqual([
      'coolify:p1:u9', 'fqdn:vitrin.com.tr', 'klasor:/projeler/vitrin',
    ]);
  });
});

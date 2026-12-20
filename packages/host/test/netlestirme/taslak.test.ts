import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OfisYaml } from '@ofis/contracts';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { NetlestirmeHatasi } from '../../src/netlestirme/depo.js';
import { NetlestirmeServisi } from '../../src/netlestirme/servis.js';
import { dogrulanmaYuzdesi } from '../../src/netlestirme/taslak.js';

const AN = Date.parse('2026-11-25T09:00:00.000Z');
const YAML: OfisYaml = {
  surum: 4,
  ofis: { ad: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, atlas: { ad: 'Atlas' } },
  projeler: {
    atlas: { kurum: 'atlas', yol: '/projeler/atlas', canli: { url: 'https://atlas.com' } },
  },
};

let dizin: string;
let dbYolu: string;
let db: Db;
beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'nl-taslak-'));
  dbYolu = join(dizin, 'ofis.db');
  db = dbAc(dbYolu);
  migrationUygula(db);
});
afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

function servisAc(aktifDb: Db): NetlestirmeServisi {
  return new NetlestirmeServisi({
    db: aktifDb, musteriDepo: new MusteriDepo(aktifDb), bagDepo: new BagDepo(aktifDb), saat: () => AN,
    kaynaklar: {
      repolar: [
        { normalizedFullName: 'ortak/site', owner: 'ortak', roles: ['collaborator'], localPath: null },
      ].length ? () => [{ normalizedFullName: 'ortak/site', owner: 'ortak', roles: ['collaborator'], localPath: null }] : () => [],
      coolify: () => ({ ipler: new Set(['203.0.113.5']), uygulamalar: [] }),
      kesif: () => [
        {
          alan: 'atlas.com', fqdnler: ['atlas.com'], bitisGun: '2027-08-01',
          bitisKaynagi: 'rdap', bitisDogrulamaAt: AN, kayitSirketi: 'IHS', aKayitlari: ['203.0.113.5'], cname: null,
        },
      ],
      klasorler: () => [],
      etkin: () => YAML,
      kasaFqdnleri: () => ['atlas.com'],
    },
  });
}

describe('netleştirme taslak ve yarıda bırakma', () => {
  it('kendi kurumu ic_marka varsayar; ortak repo yalnız öneri verir; sahiplik bilinmiyor/dogrulanacak kalır', () => {
    const s = servisAc(db);
    s.yenile();

    const ic = s.kart({ kume: 'fqdn:atlas.com' }).kart;
    expect(ic?.taslak.iliski).toBe('ic_marka');
    expect(ic?.oneriler).toMatchObject({ iliski: 'ic_marka', kasaFaturaFqdnleri: ['atlas.com'], coolifyBizimSunucu: true });
    expect(ic?.taslak.varliklar[0]?.hizmet).toMatchObject({
      hesapSahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak',
    });

    const ortak = s.kart({ kume: 'repo:ortak/site' }).kart;
    expect(ortak?.taslak.iliski).toBeNull();
    expect(ortak?.oneriler.iliski).toBe('ortak_uzerinden');
  });

  it('yarıda bırakma: taslak kaydedilir, DB kapanıp yeniden açılınca aynı taslak ve revizyon sürer', () => {
    const s1 = servisAc(db);
    s1.yenile();
    const ilk = s1.kart({ kume: 'fqdn:atlas.com' }).kart!;
    expect(ilk.revizyon).toBe(1);

    const guncelTaslak = {
      ...ilk.taslak,
      kimin: { mod: 'yeni' as const, ad: 'Atlas', sirket: null, slug: 'atlas' },
      sonraSor: ['bedel', 'bakim'],
      not: 'Yarıda kaldı, yarın sürdür',
    };
    const kayit = s1.taslakKaydet({ kume: ilk.kume, revizyon: 1, taslak: guncelTaslak }).kart;
    expect(kayit.revizyon).toBe(2);

    // Eski revizyon reddedilir
    expect(() => s1.taslakKaydet({ kume: ilk.kume, revizyon: 1, taslak: guncelTaslak })).toThrow(NetlestirmeHatasi);

    // Host yeniden açılır
    db.kapat();
    db = dbAc(dbYolu);
    const s2 = servisAc(db);
    const geri = s2.kart({ kume: ilk.kume }).kart!;
    expect(geri.revizyon).toBe(2);
    expect(geri.taslak.not).toBe('Yarıda kaldı, yarın sürdür');
    expect(geri.taslak.sonraSor).toEqual(['bedel', 'bakim']);
    expect(geri.taslak.kimin).toEqual({ mod: 'yeni', ad: 'Atlas', sirket: null, slug: 'atlas' });
  });

  it('doğrulanma yüzdesi yalnız yazılan alanları sayar; sonraSor ve not etkilemez', () => {
    const temel = {
      kimin: { mod: 'yeni' as const, ad: 'X', sirket: null, slug: 'x' },
      iliski: 'dogrudan' as const,
      isDurumu: 'canli' as const,
      varliklar: [],
      baglar: [],
      sonraSor: [],
      not: '',
    };
    expect(dogrulanmaYuzdesi(temel)).toBe(100);
    expect(dogrulanmaYuzdesi({ ...temel, sonraSor: ['bedel', 'ortak_payi'], not: 'ek' })).toBe(100);
  });
});

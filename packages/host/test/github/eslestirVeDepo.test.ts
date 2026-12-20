import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATANMAMIS_KURUM_ROZETI, OfisYamlSemasi } from '@ofis/contracts';
import { dbAc, type Db } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import {
  canonicalGithubRemote,
  dogrulanmisGithubRemote,
  kurumOner,
  repoKartiOlustur,
  yerelProjeHaritasiKur,
} from '../../src/github/eslestir.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { kayitModu002 } from '../../src/migrations/002_kayit_modu.js';
import { intake003 } from '../../src/migrations/003_m1a_intake.js';
import { m1aOutbox004 } from '../../src/migrations/004_m1a_outbox.js';
import { ENVANTER_TABLOLARI, envanter005 } from '../../src/migrations/005_m2_envanter.js';
import { migrationUygula, semaSurumu } from '../../src/migrations/index.js';

const ORNEK_YAML = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis' },
  kurumlar: {
    meanval: { ad: 'Meanval', takmaAd: 'Kurum A', github: { sahipler: ['meanval'] } },
    kisisel: { ad: 'Kişisel' },
    ark: { ad: 'ARK', github: { repolar: ['ornek-gelistirici/ark-sso', 'ornekkullanici/ark-web'] } },
    atlas: {
      ad: 'Atlas',
      github: { repolar: ['ornek-gelistirici/atlas', 'ornek-gelistirici/atlas-kids'] },
    },
    selvi: { ad: 'Selvi', github: { sahipler: ['Selvi-Project'] } },
  },
  projeler: {
    Selvi: {
      kurum: 'selvi',
      yol: '/Users/ornek/Documents/Projelerim/Selvi',
      durum: 'aktif',
    },
    atlas: {
      kurum: 'atlas',
      yol: '/Users/ornek/Documents/Projelerim/atlas',
      repoId: 'ornek-gelistirici/atlas',
      durum: 'aktif',
    },
  },
});

let dizin: string;
let db: Db;
let depo: EnvanterDeposu;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-gh-'));
  db = dbAc(join(dizin, 'ofis.db'));
  migrationUygula(db, [cekirdek001, kayitModu002, intake003, m1aOutbox004, envanter005]);
  depo = new EnvanterDeposu(db);
});

afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('005_m2_envanter migration ve EnvanterDeposu', () => {
  it('repo_inventory, contribution ve inventory_sync tablolarını kurar ve kısıtları uygular', () => {
    expect(semaSurumu(db)).toBe(5);
    const tablolar = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((s) => s.name);
    for (const t of ENVANTER_TABLOLARI) expect(tablolar).toContain(t);

    // Geçersiz clone_state ve yabancı anahtar reddedilir
    expect(() =>
      db.run(
        `INSERT INTO repo_inventory VALUES ('r1', NULL, 'a/b', 'a/b', 'a', '[]', NULL, NULL, 'bozuk', 'aktif', NULL, 1, 'complete', '{}')`,
      ),
    ).toThrow();
    expect(() =>
      db.run(
        `INSERT INTO contribution VALUES ('c1', 'olmayan', 'u', 'commit', 1, NULL, '2026-01-01', '2026-06-01', 's', 'complete', 1)`,
      ),
    ).toThrow();
  });

  it('tohum içe aktarım, 120 kayıt ve kullanıcı override korumasını doğrular', () => {
    const satirlar = Array.from({ length: 120 }, (_, i) => ({
      fullName: `ornekkullanici/repo-${i + 1}`,
      roles: ['owner' as const],
      suggestedState: (i < 13 ? 'aktif' : 'arsiv') as 'aktif' | 'arsiv',
    }));
    expect(depo.tohumIceAktar(satirlar, 1000)).toBe(120);
    // İkinci kez çağrılınca çift kayıt oluşmaz
    expect(depo.tohumIceAktar(satirlar, 2000)).toBe(0);
    expect(depo.tumRepolar()).toHaveLength(120);

    // Override kaydı metadata_json içinde saklanır
    const r = depo.repoBul('ornekkullanici/repo-1');
    expect(r).not.toBeNull();
    expect(depo.overrideAyarla(r!.id, { durumOverride: 'gecici', kurumOverride: 'ark' })).toBe(true);
    const guncel = depo.repoBul(r!.id);
    expect(guncel?.metadata.durumOverride).toBe('gecici');
    expect(guncel?.metadata.kurumOverride).toBe('ark');
  });

  it('M2 GitHub arşiv varsayılanını düzeltir; tohum önerisini ve kullanıcının arşiv kararını korur', () => {
    depo.tohumIceAktar([
      { fullName: 'org/eski', roles: ['owner'], suggestedState: 'arsiv', isArchived: true },
      { fullName: 'org/tohum', roles: ['owner'], suggestedState: 'arsiv', isArchived: false },
    ], 10);
    db.run(`UPDATE repo_inventory SET metadata_json = json_set(metadata_json, '$.sourceScopes', json_array('user/repos:owner'))
      WHERE normalized_full_name = 'org/eski'`);
    const eski = depo.repoBul('org/eski');
    expect(eski).toMatchObject({ suggestedState: 'beklemede', metadata: { isArchived: true } });
    expect(depo.repoBul('org/tohum')?.suggestedState).toBe('arsiv');
    depo.overrideAyarla('org/eski', { durumOverride: 'arsiv' });
    const kullanici = depo.repoBul('org/eski')!;
    expect(repoKartiOlustur({ kayit: kullanici, katkilar: [], yaml: null, yerel: undefined, hesap: null }))
      .toMatchObject({ effectiveState: 'arsiv', stateSource: 'override', isArchived: true, suggestedState: 'beklemede' });
  });
});

describe('yerel eşleştirme, uzak projeler, kurum önerisi ve rozetler', () => {
  it('canonicalGithubRemote: HTTPS ve SSH biçimlerini normalize eder, GitHub dışını eler', () => {
    expect(canonicalGithubRemote('https://github.com/Selvi-Project/Selvi.git')).toBe('selvi-project/selvi');
    expect(canonicalGithubRemote('git@github.com:ornek-gelistirici/demo-arac.git')).toBe('ornek-gelistirici/demo-arac');
    expect(canonicalGithubRemote('ssh://git@github.com/ornekkullanici/ekin-web')).toBe('ornekkullanici/ekin-web');
    expect(canonicalGithubRemote('https://gitlab.com/org/repo.git')).toBeNull();
  });

  it('yalova-ilkeder, selvi-kopya ve demo-arac uzak görünür; selvi-kopya Selvi ile birleşmez', async () => {
    const yerelHarita = await yerelProjeHaritasiKur(ORNEK_YAML, async (yol) => {
      if (yol.endsWith('/Selvi')) return 'git@github.com:Selvi-Project/Selvi.git';
      return null;
    });
    expect(yerelHarita.get('selvi-project/selvi')?.projeId).toBe('Selvi');
    expect(yerelHarita.get('ornek-gelistirici/atlas')?.projeId).toBe('atlas');

    depo.tohumIceAktar(
      [
        { fullName: 'Selvi-Project/Selvi', roles: ['org_member'], suggestedState: 'aktif', ownerType: 'Organization' },
        { fullName: 'ornekkullanici/yalova-ilkeder', roles: ['owner'], suggestedState: 'aktif', ownerType: 'User' },
        { fullName: 'ornekkullanici/selvi-kopya', roles: ['owner'], suggestedState: 'aktif', ownerType: 'User' },
        { fullName: 'ornek-gelistirici/demo-arac', roles: ['collaborator'], suggestedState: 'aktif', ownerType: 'User' },
        { fullName: 'ornek-gelistirici/atlas', roles: ['collaborator'], suggestedState: 'aktif', ownerType: 'User' },
        { fullName: 'ornek-gelistirici/ark-sso', roles: ['collaborator'], suggestedState: 'aktif', ownerType: 'User' },
      ],
      5000,
    );

    depo.katkilariKaydet(
      [
        {
          repoFullName: 'ornek-gelistirici/atlas',
          repoNodeId: null,
          actor: 'ornekkullanici',
          kind: 'commit',
          count: 157,
          mergedCount: null,
          windowStart: '2026-05-01T00:00:00Z',
          windowEnd: '2026-11-01T00:00:00Z',
          source: 'rest:commits',
          completeness: 'window_limited',
        },
        {
          repoFullName: 'ornek-gelistirici/atlas',
          repoNodeId: null,
          actor: 'ornekkullanici',
          kind: 'pr',
          count: 1,
          mergedCount: 1,
          windowStart: '2026-05-01T00:00:00Z',
          windowEnd: '2026-11-01T00:00:00Z',
          source: 'rest:search_issues',
          completeness: 'window_limited',
        },
        {
          repoFullName: 'Selvi-Project/Selvi',
          repoNodeId: null,
          actor: 'ornekkullanici',
          kind: 'pr',
          count: 12,
          mergedCount: 11,
          windowStart: '2026-05-01T00:00:00Z',
          windowEnd: '2026-11-01T00:00:00Z',
          source: 'rest:search_issues',
          completeness: 'window_limited',
        },
      ],
      5000,
    );

    const katkilar = depo.katkilarHaritasi();
    const kartAl = (ad: string) => {
      const k = depo.repoBul(ad)!;
      return repoKartiOlustur({
        kayit: k,
        katkilar: katkilar.get(k.id) ?? [],
        yaml: ORNEK_YAML,
        yerel: yerelHarita.get(k.normalizedFullName),
        hesap: 'ornekkullanici',
      });
    };

    // M2 kabul 3: üç uzak örnek aktif önerisiyle uzak görünür
    for (const uzakAd of [
      'ornekkullanici/yalova-ilkeder',
      'ornekkullanici/selvi-kopya',
      'ornek-gelistirici/demo-arac',
    ]) {
      const kart = kartAl(uzakAd);
      expect(kart.cloneState).toBe('remote');
      expect(kart.localPath).toBeNull();
      expect(kart.rozetler.yerlesim).toBe('uzak');
      expect(kart.effectiveState).toBe('aktif');
      expect(kart.kurumKaynagi).toBe('atanmamis');
      expect(kart.rozetler.kurumEtiketi).toBe(ATANMAMIS_KURUM_ROZETI);
    }

    // M2 kabul 4 & v4 §26.3: aynı sahip `ornek-gelistirici` iki farklı kuruma doğru ayrılır
    const algo = kartAl('ornek-gelistirici/atlas');
    expect(algo.rozetler.yerlesim).toBe('yerel');
    expect(algo.kurumId).toBe('atlas');
    expect(algo.kurumKaynagi).toBe('yaml');
    expect(algo.rozetler.sahiplik).toBe('ornek-gelistirici / collaborator');
    expect(algo.rozetler.katkiEtiketi).toContain('157 commit');
    expect(algo.rozetler.katkiEtiketi).toContain('1 PR (1 merged)');

    const arkSso = kartAl('ornek-gelistirici/ark-sso');
    expect(arkSso.kurumId).toBe('ark');
    expect(arkSso.kurumKaynagi).toBe('oneri');
    expect(arkSso.rozetler.kurumEtiketi).toBe('ARK (öneri)');

    const selvi = kartAl('Selvi-Project/Selvi');
    expect(selvi.rozetler.yerlesim).toBe('yerel');
    expect(selvi.rozetler.sahiplik).toBe('Selvi-Project / org üyesi');
    expect(selvi.rozetler.katkiEtiketi).toContain('12 PR (11 merged)');

    // Tek repo override kurum önerisinin önüne geçer
    const cmd = depo.repoBul('ornek-gelistirici/demo-arac')!;
    depo.overrideAyarla(cmd.id, { kurumOverride: 'meanval' });
    expect(kurumOner(depo.repoBul(cmd.id)!, ORNEK_YAML, undefined)).toEqual({
      kurumId: 'meanval',
      kaynak: 'override',
      etiket: 'Meanval',
    });
  });
});

describe('kusur 15: SSH takma adlı remote envanterde yerel eşlenir', () => {
  it('canonicalGithubRemote takma adı owner/repo yapar; GitHub dışı ve kurumsal sunucu null', () => {
    expect(canonicalGithubRemote('git@github-ark:ark/ark-web.git')).toBe('ark/ark-web');
    expect(canonicalGithubRemote('git@github.com-meanval:Meanval/Site.git')).toBe('meanval/site');
    expect(canonicalGithubRemote('git@github-ent.sirket.com:ark/ark-web.git')).toBeNull();
    expect(canonicalGithubRemote('git@gitlab.com:ark/ark-web.git')).toBeNull();
  });
});

describe('bulgu 8: envanter eşlemesi klonla aynı doğrulanmış takma ad eşlemesini kullanır', () => {
  const yaml = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'O' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
    projeler: { 'ark-web': { kurum: 'meanval', yol: '/k/ark-web' } },
  });
  const remote = async () => 'git@github-kurum:ark/ark-web.git';

  it('kurumsal sunucuya çözülen ya da çözülemeyen takma ad eşlenmez; github.com\'a çözülen eşlenir', async () => {
    expect((await yerelProjeHaritasiKur(yaml, remote, async () => 'git.sirket.com')).has('ark/ark-web')).toBe(false);
    expect((await yerelProjeHaritasiKur(yaml, remote, async () => null)).has('ark/ark-web')).toBe(false);
    expect((await yerelProjeHaritasiKur(yaml, remote, async () => 'github.com')).get('ark/ark-web')?.projeId).toBe('ark-web');
  });

  it('dogrulanmisGithubRemote: düz github.com remote çözücü çağırmaz; takma ad yalnız GitHub hostuna çözülürse geçer', async () => {
    const coz = vi.fn(async (ad: string) => (ad === 'github-ark' ? 'ssh.github.com' : 'git.sirket.com'));
    expect(await dogrulanmisGithubRemote('git@github.com:a/b.git', coz)).toBe('a/b');
    expect(await dogrulanmisGithubRemote('https://github.com/a/b', coz)).toBe('a/b');
    expect(coz).not.toHaveBeenCalled();
    expect(await dogrulanmisGithubRemote('git@github-ark:a/b.git', coz)).toBe('a/b');
    expect(await dogrulanmisGithubRemote('git@github-x:a/b.git', coz)).toBeNull();
    expect(await dogrulanmisGithubRemote('https://gitlab.com/a/b', coz)).toBeNull();
  });
});

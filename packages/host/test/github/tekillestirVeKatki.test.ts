import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GhIstemcisi, type GhCalistirici } from '../../src/github/ghIstemci.js';
import { birYillikPencerelereBol, katkilariTopla, tarihAraliginiBol } from '../../src/github/katki.js';
import { envanterBirlestir, type HamGithubRepo } from '../../src/github/tekillestir.js';

const FIXTURE_KOK = resolve(import.meta.dirname, '../../../../fixtures/gh');

function fixtureOku(ad: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(FIXTURE_KOK, ad), 'utf8')) as Record<string, unknown>;
}

function sahteRepo(
  no: number,
  sahip: string,
  ad: string,
  ek: Partial<HamGithubRepo> = {},
): HamGithubRepo {
  return {
    id: 10_000 + no,
    node_id: `R_node_${no}`,
    full_name: `${sahip}/${ad}`,
    owner: { login: sahip, type: ek.owner?.type ?? 'User' },
    fork: false,
    archived: false,
    private: true,
    pushed_at: '2026-11-15T10:00:00Z',
    permissions: { admin: true, push: true, pull: true },
    ...ek,
  };
}

describe('envanterBirlestir: 120 kayıt + 100+30 farkı + tekilleştirme', () => {
  it('GitHub arşivi yeni depoda ofis arşivi üretmez', () => {
    const sonuc = envanterBirlestir({
      partiler: [{ kapsam: 'user/repos:owner', repolar: [sahteRepo(1, 'hesap', 'arsivli', { archived: true })] }],
    });
    expect(sonuc.kayitlar).toMatchObject([{ suggestedState: 'beklemede', metadata: { isArchived: true } }]);
    expect(sonuc.istatistik.arsivliGithub).toBe(1);
  });

  it('120 non-fork + 5 sahip fork + 5 collab∩org örtüşmesini kayıpsız ve çiftsiz birleştirir (100+30 farkı)', () => {
    // 16 Kas senaryosu (plan §22.1, S8 §5):
    // owner: 61 non-fork + 5 fork = 66
    // org_member: 34 non-fork (toplam owner+org = 100)
    // collaborator: 25 yalnız collab + 5 org ile örtüşen = 30
    // Ham affiliation toplamı = 100 + 30 = 130; tekil = 125 (120 non-fork + 5 sahip fork)
    const ownerNonFork = Array.from({ length: 61 }, (_, i) => sahteRepo(i + 1, 'ornekkullanici', `own-${i + 1}`));
    const ownerForks = Array.from({ length: 5 }, (_, i) =>
      sahteRepo(100 + i + 1, 'ornekkullanici', `fork-${i + 1}`, {
        fork: true,
        parent: { full_name: `upstream/fork-${i + 1}` },
      }),
    );
    const orgRepolar = Array.from({ length: 34 }, (_, i) =>
      sahteRepo(200 + i + 1, `org${(i % 5) + 1}`, `org-repo-${i + 1}`, {
        owner: { login: `org${(i % 5) + 1}`, type: 'Organization' },
        permissions: { push: true, pull: true },
      }),
    );
    const ortak5 = orgRepolar.slice(0, 5);
    const yalnizCollab = Array.from({ length: 25 }, (_, i) =>
      sahteRepo(300 + i + 1, 'ornek-gelistirici', `collab-${i + 1}`, {
        permissions: { push: true, pull: true },
      }),
    );

    const sonuc = envanterBirlestir({
      hesap: 'ornekkullanici',
      hamAffiliation: { owner: 66, orgMember: 34, collaborator: 30 },
      partiler: [
        { kapsam: 'user/repos:owner', rolIpucu: 'owner', repolar: [...ownerNonFork, ...ownerForks] },
        { kapsam: 'user/repos:organization_member', rolIpucu: 'org_member', repolar: orgRepolar },
        { kapsam: 'user/repos:collaborator', rolIpucu: 'collaborator', repolar: [...ortak5, ...yalnizCollab] },
      ],
    });

    expect(sonuc.kapsam).toBe('complete');
    expect(sonuc.istatistik.toplamTekil).toBe(125);
    expect(sonuc.istatistik.nonFork).toBe(120);
    expect(sonuc.istatistik.fork).toBe(5);
    expect(sonuc.istatistik.yinelenme).toBe(5);
    expect(sonuc.kapsamFarki.hamToplam).toBe(130);
    expect(sonuc.kapsamFarki.tekilToplam).toBe(125);
    expect(sonuc.kapsamFarki.nonForkToplam).toBe(120);
    expect(sonuc.kapsamFarki.ortusmeSayisi).toBe(5);
    expect(sonuc.kapsamFarki.forkToplam).toBe(5);
    expect(sonuc.kapsamFarki.fark).toBe(5);
    expect(sonuc.kapsamFarki.aciklama).toContain('130');
    expect(sonuc.kapsamFarki.aciklama).toContain('120 non-fork');

    // Örtüşen 5 kayıtta her iki rol de korunur
    const ornekOrtak = sonuc.kayitlar.find((k) => k.nodeId === 'R_node_201');
    expect(ornekOrtak?.roles).toEqual(['collaborator', 'org_member']);
  });

  it('çoklu sayfa/örgüt/katkı overlap fixture çiftsiz birleşir ve yeniden adlandırmada alias korunur', () => {
    const rOrtak = sahteRepo(2, 'Selvi-Project', 'Selvi', {
      owner: { login: 'Selvi-Project', type: 'Organization' },
      permissions: { push: true, pull: true },
    });
    const ilk = envanterBirlestir({
      hesap: 'ornekkullanici',
      partiler: [
        { kapsam: 'user/repos:page1', repolar: [sahteRepo(1, 'ornekkullanici', 'eski-ad'), rOrtak] },
        { kapsam: 'user/repos:page2', rolIpucu: 'collaborator', repolar: [rOrtak] },
        { kapsam: 'orgs/Selvi-Project/repos', rolIpucu: 'org_member', repolar: [rOrtak] },
        {
          kapsam: 'graphql:contributions',
          rolIpucu: 'contributor',
          repolar: [
            { node_id: 'R_node_2', nameWithOwner: 'Selvi-Project/Selvi', viewerPermission: 'WRITE' },
            { node_id: 'R_node_9', nameWithOwner: 'Appnova-EU-OU/jerico', owner: { login: 'Appnova-EU-OU', __typename: 'Organization' }, viewerPermission: 'READ', isPrivate: false },
          ],
        },
      ],
    });

    expect(ilk.istatistik.toplamTekil).toBe(3);
    const selvi = ilk.kayitlar.find((k) => k.nodeId === 'R_node_2');
    expect(selvi?.roles).toEqual(['collaborator', 'contributor', 'org_member']);
    expect(selvi?.metadata.sourceScopes).toHaveLength(4);

    // Yeniden adlandırma: R_node_1 eski-ad → yeni-ad
    const ikinci = envanterBirlestir({
      mevcut: ilk.kayitlar,
      hesap: 'ornekkullanici',
      partiler: [
        { kapsam: 'user/repos:owner', rolIpucu: 'owner', repolar: [sahteRepo(1, 'ornekkullanici', 'yeni-ad')] },
        { kapsam: 'orgs/Selvi-Project/repos', rolIpucu: 'org_member', repolar: [rOrtak] },
      ],
    });

    expect(ikinci.istatistik.yeniAdlandirma).toBe(1);
    const yenilenen = ikinci.kayitlar.find((k) => k.nodeId === 'R_node_1');
    expect(yenilenen?.fullName).toBe('ornekkullanici/yeni-ad');
    expect(yenilenen?.metadata.aliases).toEqual(['ornekkullanici/eski-ad']);
    // Bu senkronda görünmeyen harici repo silinmez, accessUnverified olur
    const harici = ikinci.kayitlar.find((k) => k.nodeId === 'R_node_9');
    expect(harici?.metadata.accessUnverified).toBe(true);
    expect(ikinci.istatistik.toplamTekil).toBe(3);
  });
});

describe('katki boru hattı: 1 yıl sınırı, kısıtlı özel katkı ve arama tarih dilimleme', () => {
  it('1 yıldan uzun pencereyi <= 1 yıllık dilimlere böler ve tarih aralığını ortadan böler', () => {
    const pencereler = birYillikPencerelereBol('2024-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    expect(pencereler.length).toBeGreaterThanOrEqual(2);
    for (const p of pencereler) {
      expect(Date.parse(p.bitis) - Date.parse(p.baslangic)).toBeLessThanOrEqual(365 * 24 * 60 * 60 * 1000);
    }

    const bol = tarihAraliginiBol('2026-01-01', '2026-01-10');
    expect(bol).toEqual([
      { baslangic: '2026-01-01', bitis: '2026-01-05' },
      { baslangic: '2026-01-06', bitis: '2026-01-10' },
    ]);
    expect(tarihAraliginiBol('2026-01-01', '2026-01-01')).toBeNull();
  });

  it('fixtures/gh GraphQL + kısıtlı özel katkı + 1000 tavanında tarih dilimli PR aramasını işler', async () => {
    const ccFixture = fixtureOku('graphql-contributions.sample.json');
    const rctFixture = fixtureOku('graphql-repositories-contributed-to.sample.json');
    const aramaCagrilari: string[] = [];

    const sahte: GhCalistirici = async (arg) => {
      if (arg[0] === 'api' && arg[1] === 'graphql') {
        const sorgu = arg.find((a) => a.startsWith('query=')) ?? '';
        if (sorgu.includes('contributionsCollection')) {
          return { ok: true, kod: 0, stdout: JSON.stringify({ data: ccFixture['data'] }), stderr: '' };
        }
        if (sorgu.includes('repositoriesContributedTo')) {
          return { ok: true, kod: 0, stdout: JSON.stringify({ data: rctFixture['data'] }), stderr: '' };
        }
      }
      if (arg[0] === 'api' && arg[1]?.startsWith('search/issues')) {
        aramaCagrilari.push(arg[1]);
        // İlk tam aralıkta 1200 sonuç döndürerek tarih dilimlemeyi tetikle
        if (arg[1].includes('2025-11-22..2026-11-22')) {
          return {
            ok: true,
            kod: 0,
            stdout: JSON.stringify([[{ total_count: 1200, items: [] }]]),
            stderr: '',
          };
        }
        return {
          ok: true,
          kod: 0,
          stdout: JSON.stringify([
            [
              {
                total_count: 2,
                items: [
                  {
                    repository_url: 'https://api.github.com/repos/Selvi-Project/Selvi',
                    pull_request: { merged_at: '2026-06-01T10:00:00Z' },
                  },
                  {
                    repository_url: 'https://api.github.com/repos/Selvi-Project/Selvi',
                    pull_request: { merged_at: null },
                  },
                ],
              },
            ],
          ]),
          stderr: '',
        };
      }
      return { ok: false, kod: 1, stdout: '', stderr: 'beklenmeyen çağrı' };
    };

    const istemci = new GhIstemcisi({ calistirici: sahte });
    const sonuc = await katkilariTopla({
      istemci,
      hesap: '<HESAP_ID>',
      baslangicIso: '2025-11-22T00:00:00Z',
      bitisIso: '2026-11-22T00:00:00Z',
    });

    expect(sonuc.ozelKatkiKisitli).toBe(true);
    expect(sonuc.kisitliKatkiSayisi).toBe(2495);
    expect(sonuc.hatalar).toMatchObject([{ kapsam: 'graphql:repositoriesContributedTo', kod: 'gecersiz_yanit' }]);
    // contributionsCollection (2) + repositoriesContributedTo (2)
    expect(sonuc.kesfedilenRepolar).toHaveLength(4);
    expect(sonuc.katkilar.some((k) => k.completeness === 'restricted_private')).toBe(true);
    // 1000 tavanı aşıldığı için 1 üst + 2 alt dilim = 3 arama yapıldı
    expect(aramaCagrilari).toHaveLength(3);
    const prKatkisi = sonuc.katkilar.filter((k) => k.source === 'rest:search_issues');
    expect(prKatkisi).toHaveLength(2);
    expect(prKatkisi[0]?.mergedCount).toBe(1);
    expect(prKatkisi[0]?.count).toBe(2);
  });

  it('kısıtlı katkıda bilinen depoların kişisel commitlerini sayfalar; push tarihi katkı sayılmaz', async () => {
    const repo = { id: 'R_diger', nameWithOwner: 'diger/proje', pushedAt: '2026-11-22T00:00:00Z' };
    const calistirici: GhCalistirici = async (arg) => {
      const yol = arg[1] ?? '';
      let veri: unknown;
      if (yol === 'graphql' && arg.some((a) => a.includes('contributionsCollection'))) {
        veri = { data: { viewer: { login: 'kullanici', contributionsCollection: { restrictedContributionsCount: 1 } } } };
      } else if (yol === 'graphql') {
        const ikinci = arg.includes('after=sonraki');
        veri = { data: { viewer: { login: 'kullanici', repositoriesContributedTo: {
          totalCount: 2, nodes: [ikinci ? { ...repo, id: 'R_iki', nameWithOwner: 'diger/iki' } : repo],
          pageInfo: { hasNextPage: !ikinci, endCursor: ikinci ? null : 'sonraki' },
        } } } };
      } else if (yol.startsWith('repos/diger/proje/commits?author=kullanici&')) {
        veri = [[{ sha: 'bir' }], [{ sha: 'iki' }]];
      } else if (yol.startsWith('repos/diger/iki/commits?author=kullanici&')) {
        veri = [];
      } else if (yol.startsWith('search/issues?')) {
        veri = [{ total_count: 0, items: [] }];
      } else {
        throw new Error('Beklenmeyen sahte çağrı');
      }
      return { ok: true, kod: 0, stdout: JSON.stringify(veri), stderr: '' };
    };
    const sonuc = await katkilariTopla({
      istemci: new GhIstemcisi({ calistirici }), hesap: 'kullanici',
      baslangicIso: '2025-11-22T00:00:00Z', bitisIso: '2026-11-22T00:00:00Z',
    });
    expect(sonuc.hatalar).toEqual([]);
    expect(sonuc.kesfedilenRepolar).toHaveLength(2);
    expect(sonuc.katkilar).toMatchObject([{ repoFullName: 'diger/proje', actor: 'kullanici', kind: 'commit', count: 2, source: 'rest:commits' }]);
  });
});

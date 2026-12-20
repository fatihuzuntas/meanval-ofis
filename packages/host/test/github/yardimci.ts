import { OfisYamlSemasi } from '@ofis/contracts';
import type { GhCalistirici } from '../../src/github/ghIstemci.js';

export const YAML_TEST = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis' },
  kurumlar: {
    meanval: { ad: 'Meanval', takmaAd: 'Kurum M' },
    kisisel: { ad: 'Kişisel' },
    yildiz: { ad: 'YİLDİZ', takmaAd: 'Dernek A' },
  },
  projeler: {
    ekin: {
      kurum: 'meanval',
      ad: 'EKIN',
      yol: '/Users/ornek/Documents/Projelerim/ekin',
      repoId: 'ornekkullanici/ekin-web',
      durum: 'aktif',
    },
    lig: {
      kurum: 'yildiz',
      ad: 'lig',
      yol: '/Users/ornek/Documents/Projelerim/lig',
      repoId: 'ornekkullanici/bilge-lig',
      durum: 'beklemede',
    },
    inci: {
      kurum: 'yildiz',
      ad: 'Yalova İNCİ',
      yol: '/Users/ornek/Documents/Projelerim/yildiz-yardim-platform',
      repoId: 'ornekkullanici/yildiz-yardim-platform',
      durum: 'aktif',
    },
  },
  github: {
    hesap: 'ornekkullanici',
    kapsam: ['owner', 'org', 'collaborator', 'contributions', 'forks'],
    senkronSaat: 6,
    kullaniciDurumunuKoru: true,
  },
});

export function tamSahteGh(senaryo: { ssoOrg?: string; kotaHatasi?: boolean; agHatasi?: boolean } = {}): GhCalistirici {
  return async (arg) => {
    if (senaryo.agHatasi) {
      return { ok: false, kod: 1, stdout: '', stderr: 'dial tcp: lookup api.github.com: ENOTFOUND' };
    }
    if (senaryo.kotaHatasi) {
      return { ok: false, kod: 1, stdout: '', stderr: 'HTTP 429 API rate limit exceeded' };
    }
    if (arg[0] === 'api' && arg[1]?.includes('affiliation=owner')) {
      return {
        ok: true,
        kod: 0,
        stdout: JSON.stringify([
          [
            {
              node_id: 'R_esam',
              full_name: 'ornekkullanici/ekin-web',
              owner: { login: 'ornekkullanici', type: 'User' },
              private: true,
              fork: false,
              archived: false,
              pushed_at: '2026-11-20T12:00:00Z',
              permissions: { admin: true, push: true, pull: true },
            },
            {
              node_id: 'R_lig',
              full_name: 'ornekkullanici/bilge-lig',
              owner: { login: 'ornekkullanici', type: 'User' },
              private: true,
              fork: false,
              archived: false,
              pushed_at: '2026-11-18T12:00:00Z',
              permissions: { admin: true },
            },
            {
              node_id: 'R_ihh',
              full_name: 'ornekkullanici/yildiz-yardim-platform',
              owner: { login: 'ornekkullanici', type: 'User' },
              private: true,
              fork: false,
              archived: false,
              pushed_at: '2026-11-19T12:00:00Z',
              permissions: { admin: true },
            },
          ],
        ]),
        stderr: '',
      };
    }
    if (arg[0] === 'api' && arg[1]?.includes('affiliation=organization_member')) {
      return {
        ok: true,
        kod: 0,
        stdout: JSON.stringify([
          [
            {
              node_id: 'R_org1',
              full_name: 'meanval/stk-admin',
              owner: { login: 'meanval', type: 'Organization' },
              private: true,
              fork: false,
              archived: false,
              permissions: { admin: true },
            },
          ],
        ]),
        stderr: '',
      };
    }
    if (arg[0] === 'api' && arg[1]?.includes('affiliation=collaborator')) {
      return {
        ok: true,
        kod: 0,
        stdout: JSON.stringify([
          [
            {
              node_id: 'R_yikad',
              full_name: 'ornek-sahip/yildiz',
              owner: { login: 'ornek-sahip', type: 'User' },
              private: true,
              fork: false,
              archived: false,
              permissions: { push: true },
            },
          ],
        ]),
        stderr: '',
      };
    }
    if (arg[0] === 'api' && arg[1]?.startsWith('user/orgs')) {
      return {
        ok: true,
        kod: 0,
        stdout: JSON.stringify([
          [
            { login: 'meanval' },
            { login: 'techcrewsoftware' },
            ...(senaryo.ssoOrg ? [{ login: senaryo.ssoOrg }] : []),
          ],
        ]),
        stderr: '',
      };
    }
    if (arg[0] === 'api' && arg[1] === '-i') {
      const yol = arg[2] ?? '';
      if (senaryo.ssoOrg && yol.startsWith(`orgs/${senaryo.ssoOrg}/repos`)) {
        return {
          ok: false,
          kod: 1,
          stdout: 'HTTP/2.0 403 Forbidden\r\nX-GitHub-SSO: required; url=https://github.com/sso\r\nX-RateLimit-Remaining: 4800\r\n\r\n{}',
          stderr: 'HTTP 403 Resource protected by organization SAML enforcement',
        };
      }
      if (yol === 'orgs/techcrewsoftware') {
        return {
          ok: true,
          kod: 0,
          stdout: 'HTTP/2.0 200 OK\r\nX-RateLimit-Remaining: 4799\r\n\r\n{"public_repos":0,"total_private_repos":0}',
          stderr: '',
        };
      }
      return {
        ok: true,
        kod: 0,
        stdout: 'HTTP/2.0 200 OK\r\nX-RateLimit-Remaining: 4800\r\nX-RateLimit-Reset: 1795305000\r\n\r\n[]',
        stderr: '',
      };
    }
    if (arg[0] === 'api' && arg[1]?.startsWith('orgs/techcrewsoftware/repos')) {
      return { ok: true, kod: 0, stdout: '[]', stderr: '' };
    }
    if (arg[0] === 'api' && arg[1]?.startsWith('orgs/meanval/repos')) {
      return {
        ok: true,
        kod: 0,
        stdout: JSON.stringify([
          [
            {
              node_id: 'R_org1',
              full_name: 'meanval/stk-admin',
              owner: { login: 'meanval', type: 'Organization' },
              private: true,
              fork: false,
              archived: false,
            },
          ],
        ]),
        stderr: '',
      };
    }
    if (arg[0] === 'api' && arg[1] === 'graphql') {
      const sorgu = arg.find((a) => a.startsWith('query=')) ?? '';
      if (sorgu.includes('contributionsCollection')) {
        return {
          ok: true,
          kod: 0,
          stdout: JSON.stringify({
            data: {
              viewer: {
                login: 'ornekkullanici',
                contributionsCollection: {
                  startedAt: '2025-11-22T00:00:00Z',
                  endedAt: '2026-11-22T00:00:00Z',
                  hasAnyRestrictedContributions: false,
                  restrictedContributionsCount: 0,
                  commitContributionsByRepository: [
                    {
                      contributions: { totalCount: 9 },
                      repository: {
                        id: 'R_yikad',
                        nameWithOwner: 'ornek-sahip/yildiz',
                        owner: { login: 'ornek-sahip', __typename: 'User' },
                        viewerPermission: 'WRITE',
                        isPrivate: true,
                        isFork: false,
                        isArchived: false,
                      },
                    },
                  ],
                  pullRequestContributionsByRepository: [],
                },
              },
            },
          }),
          stderr: '',
        };
      }
      return {
        ok: true,
        kod: 0,
        stdout: JSON.stringify({
          data: { viewer: { repositoriesContributedTo: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] } } },
        }),
        stderr: '',
      };
    }
    return { ok: true, kod: 0, stdout: '[]', stderr: '' };
  };
}

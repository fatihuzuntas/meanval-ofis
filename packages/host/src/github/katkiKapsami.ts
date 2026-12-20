import type { SenkronHatasi } from '@ofis/contracts';
import { z } from 'zod';
import type { GhIstemcisi } from './ghIstemci.js';
import type { HamKatkiKaydi } from './katki.js';
import type { HamGithubRepo } from './tekillestir.js';
import { repoAdiMi } from './uzlastirma.js';

const KATKI_VERILEN_REPOLAR_SORGUSU = `query($after: String) {
  viewer {
    login
    repositoriesContributedTo(
      first: 100
      after: $after
      includeUserRepositories: false
      contributionTypes: [COMMIT, PULL_REQUEST, ISSUE, REPOSITORY]
    ) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        id nameWithOwner owner { login __typename }
        viewerPermission isPrivate isFork isArchived pushedAt
      }
    }
  }
}`;

export function gqlRepoCoz(ham: unknown): HamGithubRepo | null {
  if (typeof ham !== 'object' || ham === null) return null;
  const r = ham as Record<string, unknown>;
  const ad = typeof r['nameWithOwner'] === 'string' ? r['nameWithOwner'] : null;
  if (!ad || !ad.includes('/')) return null;
  const owner = r['owner'] as { login?: string; __typename?: string } | undefined;
  return {
    node_id: typeof r['id'] === 'string' ? r['id'] : null,
    full_name: ad,
    nameWithOwner: ad,
    owner: {
      login: owner?.login ?? ad.split('/')[0] ?? '',
      ...(owner?.__typename ? { __typename: owner.__typename } : {}),
    },
    ...(typeof r['isPrivate'] === 'boolean' ? { isPrivate: r['isPrivate'] } : {}),
    ...(typeof r['isFork'] === 'boolean' ? { isFork: r['isFork'] } : {}),
    ...(typeof r['isArchived'] === 'boolean' ? { isArchived: r['isArchived'] } : {}),
    ...(typeof r['pushedAt'] === 'string' ? { pushedAt: r['pushedAt'] } : {}),
    viewerPermission: typeof r['viewerPermission'] === 'string' ? r['viewerPermission'] : null,
  };
}

const KatkiSayfasiSemasi = z.object({
  viewer: z.object({
    login: z.string().optional(),
    repositoriesContributedTo: z.object({
      totalCount: z.int().nonnegative().optional(),
      nodes: z.array(z.unknown()),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }).optional(),
    }),
  }),
});

export async function katkidaBulunulanRepolar(
  istemci: GhIstemcisi, hesap: string, hatalar: SenkronHatasi[], saat: () => number,
): Promise<HamGithubRepo[]> {
  const kapsam = 'graphql:repositoriesContributedTo';
  const eksik = () => hatalar.push({ kapsam, kod: 'gecersiz_yanit', httpDurum: null,
    mesaj: 'Katkı deposu sayfaları tamamlanamadı', zamanMs: saat() });
  const repolar = new Map<string, HamGithubRepo>();
  const imlecler = new Set<string>();
  let cursor: string | null = null;
  for (let sayfa = 0; sayfa < 20; sayfa++) {
    const res = await istemci.graphql(KATKI_VERILEN_REPOLAR_SORGUSU, cursor ? { after: cursor } : {});
    if (!res.ok) {
      hatalar.push({ kapsam, kod: res.kod, httpDurum: res.httpDurum, mesaj: res.mesaj, zamanMs: saat() });
      return [...repolar.values()];
    }
    const s = KatkiSayfasiSemasi.safeParse(res.data);
    if (!s.success) break;
    const { login, repositoriesContributedTo: baglanti } = s.data.viewer;
    if (login && hesap !== 'viewer' && login.toLowerCase() !== hesap.toLowerCase()) {
      hatalar.push({ kapsam, kod: 'kimlik', httpDurum: null, mesaj: 'GitHub katkı hesabı eşleşmiyor', zamanMs: saat() });
      return [];
    }
    for (const dugum of baglanti.nodes) {
      const repo = gqlRepoCoz(dugum);
      if (repo?.full_name) repolar.set(repo.node_id ?? repo.full_name.toLowerCase(), repo);
    }
    if (res.errors?.length) break;
    if (baglanti.pageInfo?.hasNextPage === false && repolar.size >= (baglanti.totalCount ?? 0)) {
      return [...repolar.values()];
    }
    const sonraki = baglanti.pageInfo?.endCursor;
    if (baglanti.pageInfo?.hasNextPage !== true || !sonraki || imlecler.has(sonraki)) break;
    cursor = sonraki;
    imlecler.add(sonraki);
  }
  eksik();
  return [...repolar.values()];
}

export async function eksikCommitleriTopla(sec: {
  istemci: GhIstemcisi;
  hesap: string;
  baslangicIso: string;
  bitisIso: string;
  repolar: readonly HamGithubRepo[];
  saat: () => number;
  hatalar: SenkronHatasi[];
  katkilar: HamKatkiKaydi[];
}): Promise<void> {
  const sorgu = new URLSearchParams({ author: sec.hesap, since: sec.baslangicIso, until: sec.bitisIso, per_page: '100' });
  for (const repo of sec.repolar) {
    if (!repoAdiMi(repo.full_name)) continue;
    const kapsam = `repos/${repo.full_name}/commits`;
    const res = await sec.istemci.apiSayfali(`${kapsam}?${sorgu}`);
    if (!res.ok) {
      if (res.httpDurum !== 409) {
        sec.hatalar.push({ kapsam, kod: res.kod, httpDurum: res.httpDurum, mesaj: res.mesaj, zamanMs: sec.saat() });
      }
      if (res.kod === 'ag' || res.kod === 'kota' || res.kod === 'kimlik') return;
      continue;
    }
    const commitler = new Set(res.ogeler.flatMap((c) =>
      typeof c === 'object' && c !== null && 'sha' in c && typeof c.sha === 'string' ? [c.sha] : []));
    if (res.kip === 'empty' || commitler.size !== res.ogeler.length) {
      sec.hatalar.push({ kapsam, kod: 'gecersiz_yanit', httpDurum: null, mesaj: 'Commit sayfası eksik veya geçersiz', zamanMs: sec.saat() });
      continue;
    }
    if (commitler.size === 0) continue;
    sec.katkilar.push({
      repoFullName: repo.full_name, repoNodeId: repo.node_id ?? null, actor: sec.hesap, kind: 'commit',
      count: commitler.size, mergedCount: null, windowStart: sec.baslangicIso, windowEnd: sec.bitisIso,
      source: 'rest:commits', completeness: 'window_limited',
    });
  }
}


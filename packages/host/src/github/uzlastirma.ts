import type { SenkronHatasi } from '@ofis/contracts';
import { z } from 'zod';
import type { GhIstemcisi } from './ghIstemci.js';
import type { EnvanterPartisi, HamGithubRepo, MevcutRepoKaydi } from './tekillestir.js';

export function repoAdiMi(ad: unknown): ad is string {
  return typeof ad === 'string' && /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(ad) && !/\/\.{1,2}$/.test(ad);
}

const RepoSemasi = z.object({
  full_name: z.string().optional(),
  nameWithOwner: z.string().optional(),
  node_id: z.string().nullish(),
  owner: z.object({ login: z.string().optional(), type: z.string().optional(), __typename: z.string().optional() }).nullish(),
  parent: z.object({ full_name: z.string().optional(), nameWithOwner: z.string().optional() }).nullish(),
  parentRepo: z.string().nullish(),
  archived: z.boolean().optional(), isArchived: z.boolean().optional(),
  fork: z.boolean().optional(), isFork: z.boolean().optional(),
  private: z.boolean().optional(), isPrivate: z.boolean().optional(),
  pushed_at: z.string().nullish(), pushedAt: z.string().nullish(),
  language: z.string().nullish(), viewerPermission: z.string().nullish(),
  permissions: z.object({
    admin: z.boolean().optional(), maintain: z.boolean().optional(), push: z.boolean().optional(),
    triage: z.boolean().optional(), pull: z.boolean().optional(),
  }).nullish(),
});

export function githubRepoMu(veri: unknown): veri is HamGithubRepo {
  const r = RepoSemasi.safeParse(veri);
  return r.success && repoAdiMi(r.data.full_name ?? r.data.nameWithOwner);
}

export async function eksikRepolariDogrula(
  istemci: GhIstemcisi, eksikler: readonly MevcutRepoKaydi[], partiler: EnvanterPartisi[],
  hatalar: SenkronHatasi[], saat: () => number,
): Promise<void> {
  const kesinti = (h: SenkronHatasi) => h.kod === 'ag' || h.kod === 'kota' || h.kod === 'kimlik';
  if (hatalar.some(kesinti)) return;
  const ssoOrgler = new Set(hatalar.filter((h) => h.kod === 'sso').map((h) => h.kapsam.split('/')[1]?.toLowerCase()));
  for (const eski of eksikler) {
    if (!repoAdiMi(eski.fullName) || ssoOrgler.has(eski.owner.toLowerCase())) continue;
    const kapsam = `repos/${eski.fullName}`;
    const res = await istemci.apiBaslikli(kapsam);
    if (!res.ok) {
      const hata = { kapsam, kod: res.kod, httpDurum: res.httpDurum, mesaj: res.mesaj, zamanMs: saat() };
      hatalar.push(hata);
      if (kesinti(hata)) break;
      continue;
    }
    const repo = res.veri;
    if (res.baslik.ssoGerekli || !githubRepoMu(repo) || !repo.node_id || (eski.nodeId && eski.nodeId !== repo.node_id)) {
      hatalar.push({ kapsam, kod: res.baslik.ssoGerekli ? 'sso' : 'gecersiz_yanit',
        httpDurum: res.baslik.httpDurum, mesaj: 'Repo kimliği doğrulanamadı', zamanMs: saat() });
      continue;
    }
    partiler.push({ kapsam: 'repos:uzlastirma', repolar: [repo], rolTuretme: false, kayitId: eski.id });
  }
}

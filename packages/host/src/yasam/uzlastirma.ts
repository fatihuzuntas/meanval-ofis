import type {
  OfisYaml, ProjeTanimi, ProjeUzlastirmaSatiri, ProjeUzlastirmaSonucu, RepoKarti,
} from '@ofis/contracts';
import { guncelKatkilariSec } from '../github/eslestir.js';
import type { GitGozlemi } from './git.js';
import { projeDurumu } from './kurallar.js';

type Satir = ProjeUzlastirmaSatiri;
type Gozlem = (id: string, proje: ProjeTanimi) => { git: GitGozlemi | null; sonGorev: number | null };

function yerSec(durum: Satir['durum'], bulut: boolean, kaynak: Satir['durumKaynagi']): Satir['yer'] {
  if (durum === 'haric') return 'haric';
  if (durum === 'arsiv') return 'raf';
  if (durum === 'beklemede') return 'salon';
  if (bulut) return 'kartlik';
  if (kaynak === 'suggested') return 'salon';
  return durum === 'aktif' ? 'masa' : 'pod';
}

function uzakMi(repo: RepoKarti): boolean {
  return repo.cloneState !== 'local' || repo.localPath === null;
}

function githubSinyalleri(repo: RepoKarti | undefined) {
  return {
    repoId: repo?.id ?? null,
    pushedAt: repo?.pushedAt ?? null,
    githubArsivli: repo?.isArchived ?? null,
    katkilar: repo ? guncelKatkilariSec(repo.katkilar) : [],
  };
}

export function uzlastirmaKur(
  yaml: OfisYaml | null, repolar: readonly RepoKarti[], gozlem: Gozlem,
): ProjeUzlastirmaSonucu {
  const repoEslesmeleri = new Map(repolar.map((r) => [r.projeId, r]));
  const projeler: Satir[] = Object.entries(yaml?.projeler ?? {}).map(([projeId, p]) => {
    const repo = repoEslesmeleri.get(projeId);
    const bulut = p.yol === undefined && (repo === undefined || uzakMi(repo));
    const durum = projeDurumu(p);
    return {
      projeId, ad: p.ad ?? projeId, kurumId: p.kurum, durum, durumKaynagi: 'yaml',
      yer: yerSec(durum, bulut, 'yaml'), bulut, ...gozlem(projeId, p), ...githubSinyalleri(repo),
    };
  });
  for (const repo of repolar) {
    if (repo.projeId !== null) continue;
    const bulut = uzakMi(repo);
    projeler.push({
      projeId: null, ad: repo.fullName, kurumId: repo.kurumId,
      durum: repo.effectiveState, durumKaynagi: repo.stateSource,
      yer: yerSec(repo.effectiveState, bulut, repo.stateSource), bulut,
      git: null, sonGorev: null, ...githubSinyalleri(repo),
    });
  }
  return { gizli: false, projeler };
}

export function uzlastirmaGizle(sonuc: ProjeUzlastirmaSonucu, yaml: OfisYaml | null): ProjeUzlastirmaSonucu {
  const kurumlar = new Map(Object.keys(yaml?.kurumlar ?? {}).map((id, i) => [id, `kurum-pano-${i + 1}`]));
  let projeNo = 0;
  let repoNo = 0;
  return {
    gizli: true,
    projeler: sonuc.projeler.map((p, i) => {
      const takmaAd = p.projeId === null ? undefined : yaml?.projeler?.[p.projeId]?.takmaAd;
      return {
        ...p,
        projeId: p.projeId === null ? null : `proje-pano-${i + 1}`,
        repoId: p.repoId === null ? null : `repo-uzlastirma-${i + 1}`,
        ad: p.projeId === null ? `Repo ${++repoNo}` : (takmaAd ?? `Proje ${++projeNo}`),
        kurumId: p.kurumId === null ? null : (kurumlar.get(p.kurumId) ?? null),
        pushedAt: null, githubArsivli: null, katkilar: [],
      };
    }),
  };
}

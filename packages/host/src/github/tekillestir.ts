// Saf GitHub envanter tekilleştirme, yeniden adlandırma ve kapsam farkı motoru (plan §22.1-§22.3, S8 §5-§6).
import type {
  AffiliationSayilari,
  EnvanterDurumu,
  KapsamDurumu,
  KapsamFarki,
  RepoKlonDurumu,
  RepoRolu,
  RepoSahipTuru,
  RepoYetki,
  SenkronHatasi,
} from '@ofis/contracts';

export interface HamGithubRepo {
  id?: number | string;
  node_id?: string | null;
  full_name?: string;
  nameWithOwner?: string;
  owner?: { login?: string; type?: string; __typename?: string } | null;
  fork?: boolean;
  isFork?: boolean;
  parent?: { full_name?: string; nameWithOwner?: string } | null;
  parentRepo?: string | null;
  archived?: boolean;
  isArchived?: boolean;
  private?: boolean;
  isPrivate?: boolean;
  language?: string | null;
  pushed_at?: string | null;
  pushedAt?: string | null;
  viewerPermission?: string | null;
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    triage?: boolean;
    pull?: boolean;
  } | null;
}

export interface RepoMetadata {
  ownerType: RepoSahipTuru;
  isFork: boolean;
  parentRepo: string | null;
  isArchived: boolean;
  isPrivate: boolean;
  language: string | null;
  aliases: string[];
  sourceScopes: string[];
  accessUnverified: boolean;
  durumOverride?: EnvanterDurumu | null;
  kurumOverride?: string | null;
}

export interface MevcutRepoKaydi {
  id: string;
  nodeId: string | null;
  fullName: string;
  normalizedFullName: string;
  owner: string;
  roles: RepoRolu[];
  viewerPermission: RepoYetki | null;
  localPath: string | null;
  cloneState: RepoKlonDurumu;
  suggestedState: EnvanterDurumu;
  pushedAt: string | null;
  observedAt: number;
  coverage: KapsamDurumu;
  metadata: RepoMetadata;
}

export interface EnvanterPartisi {
  kapsam: string;
  rolIpucu?: RepoRolu;
  rolTuretme?: boolean;
  kayitId?: string;
  repolar: readonly HamGithubRepo[];
}

export interface BirlestirGirdisi {
  mevcut?: readonly MevcutRepoKaydi[];
  partiler: readonly EnvanterPartisi[];
  hatalar?: readonly SenkronHatasi[];
  gozlemMs?: number;
  hesap?: string;
  /** Ham affiliation sorgu sayıları (100+30 kaynak farkını görünür kılar). */
  hamAffiliation?: Partial<AffiliationSayilari>;
}

export interface BirlestirSonucu {
  kapsam: KapsamDurumu;
  kayitlar: MevcutRepoKaydi[];
  kapsamFarki: KapsamFarki;
  istatistik: {
    toplamTekil: number;
    nonFork: number;
    fork: number;
    arsivliGithub: number;
    yinelenme: number;
    yeniAdlandirma: number;
    dogrulanamayan: number;
    hataSayisi: number;
    affiliation: AffiliationSayilari;
  };
}

interface CalismaKaydi {
  id: string;
  nodeId: string | null;
  fullName: string;
  normalizedFullName: string;
  owner: string;
  ownerType: RepoSahipTuru;
  roles: Set<RepoRolu>;
  viewerPermission: RepoYetki | null;
  localPath: string | null;
  cloneState: RepoKlonDurumu;
  suggestedState: EnvanterDurumu;
  pushedAt: string | null;
  observedAt: number;
  isFork: boolean;
  parentRepo: string | null;
  isArchived: boolean;
  isPrivate: boolean;
  language: string | null;
  aliases: Set<string>;
  sourceScopes: Set<string>;
  durumOverride: EnvanterDurumu | null;
  kurumOverride: string | null;
  accessUnverified: boolean;
  buSenkrondaGoruldu: boolean;
}

const YETKI_SIRASI: Readonly<Record<RepoYetki, number>> = {
  READ: 1, TRIAGE: 2, WRITE: 3, MAINTAIN: 4, ADMIN: 5,
};

export function yetkiTuret(
  viewerPermission: string | null | undefined,
  permissions: HamGithubRepo['permissions'],
): RepoYetki | null {
  if (typeof viewerPermission === 'string') {
    const u = viewerPermission.toUpperCase();
    if (u === 'ADMIN' || u === 'MAINTAIN' || u === 'WRITE' || u === 'TRIAGE' || u === 'READ') return u;
  }
  if (!permissions || typeof permissions !== 'object') return null;
  if (permissions.admin) return 'ADMIN';
  if (permissions.maintain) return 'MAINTAIN';
  if (permissions.push) return 'WRITE';
  if (permissions.triage) return 'TRIAGE';
  if (permissions.pull) return 'READ';
  return null;
}

function dahaYuksekYetki(a: RepoYetki | null, b: RepoYetki | null): RepoYetki | null {
  if (a === null) return b;
  if (b === null) return a;
  return YETKI_SIRASI[b] > YETKI_SIRASI[a] ? b : a;
}

function sahipTuruCoz(ham: string | undefined): RepoSahipTuru {
  return ham === 'User' || ham === 'Organization' ? ham : 'Unknown';
}

function eskiyiKopyala(eski: MevcutRepoKaydi): CalismaKaydi {
  return {
    id: eski.id,
    nodeId: eski.nodeId,
    fullName: eski.fullName,
    normalizedFullName: eski.fullName.toLowerCase(),
    owner: eski.owner,
    ownerType: eski.metadata.ownerType,
    roles: new Set(eski.roles),
    viewerPermission: eski.viewerPermission,
    localPath: eski.localPath,
    cloneState: eski.cloneState,
    suggestedState: eski.suggestedState,
    pushedAt: eski.pushedAt,
    observedAt: eski.observedAt,
    isFork: eski.metadata.isFork,
    parentRepo: eski.metadata.parentRepo,
    isArchived: eski.metadata.isArchived,
    isPrivate: eski.metadata.isPrivate,
    language: eski.metadata.language,
    aliases: new Set(eski.metadata.aliases),
    sourceScopes: new Set(eski.metadata.sourceScopes),
    durumOverride: eski.metadata.durumOverride ?? null,
    kurumOverride: eski.metadata.kurumOverride ?? null,
    accessUnverified: eski.metadata.accessUnverified,
    buSenkrondaGoruldu: false,
  };
}

/**
 * Birden fazla kaynaktan gelen repo partilerini tekilleştirir:
 * `node_id` öncelikli, `normalized_full_name` yedekli; rename'de alias korunur;
 * hata veya erişim kaybında eski kayıt silinmez (`accessUnverified: true`).
 */
export function envanterBirlestir(girdi: BirlestirGirdisi): BirlestirSonucu {
  const gozlemMs = girdi.gozlemMs ?? Date.now();
  const hatalar = girdi.hatalar ?? [];
  const hesapKucuk = girdi.hesap?.toLowerCase() ?? null;

  const nodeIndeksi = new Map<string, CalismaKaydi>();
  const adIndeksi = new Map<string, CalismaKaydi>();
  const aliasIndeksi = new Map<string, CalismaKaydi>();
  const kayitlar: CalismaKaydi[] = [];
  let yinelenme = 0;
  let yeniAdlandirma = 0;

  const kaydet = (k: CalismaKaydi): void => {
    kayitlar.push(k);
    if (k.nodeId) nodeIndeksi.set(k.nodeId, k);
    adIndeksi.set(k.normalizedFullName, k);
    for (const al of k.aliases) aliasIndeksi.set(al.toLowerCase(), k);
  };

  for (const eski of girdi.mevcut ?? []) kaydet(eskiyiKopyala(eski));

  for (const parti of girdi.partiler) {
    for (const ham of parti.repolar) {
      const fullName = (ham.full_name ?? ham.nameWithOwner ?? '').trim();
      if (!fullName.includes('/')) continue;
      const normAd = fullName.toLowerCase();
      const nodeId = typeof ham.node_id === 'string' && ham.node_id.length > 0 ? ham.node_id : null;
      const owner = (ham.owner?.login ?? fullName.split('/')[0] ?? '').trim();
      const ownerType = sahipTuruCoz(ham.owner?.type ?? ham.owner?.__typename);
      const yetki = yetkiTuret(ham.viewerPermission, ham.permissions);
      const parentRepo = ham.parent?.full_name ?? ham.parent?.nameWithOwner ?? ham.parentRepo ?? null;

      const ayniAd = adIndeksi.get(normAd);
      const eskiAd = aliasIndeksi.get(normAd);
      const adUyumlu = (k: CalismaKaydi | undefined) => k && (!nodeId || !k.nodeId || k.nodeId === nodeId) ? k : undefined;
      const dogrulanan = parti.kayitId ? kayitlar.find((k) => k.id === parti.kayitId) : undefined;
      let hedef = (nodeId ? nodeIndeksi.get(nodeId) : undefined) ?? adUyumlu(dogrulanan) ?? adUyumlu(ayniAd) ?? adUyumlu(eskiAd) ?? null;
      if (ayniAd && hedef !== ayniAd) continue;

      if (hedef !== null) {
        if (hedef.buSenkrondaGoruldu) yinelenme++;
        if (nodeId && (hedef.nodeId === nodeId || hedef === dogrulanan) && hedef.normalizedFullName !== normAd) {
          yeniAdlandirma++;
          hedef.aliases.add(hedef.fullName);
          aliasIndeksi.set(hedef.normalizedFullName, hedef);
          adIndeksi.delete(hedef.normalizedFullName);
          hedef.fullName = fullName;
          hedef.normalizedFullName = normAd;
          hedef.owner = owner;
          adIndeksi.set(normAd, hedef);
        }
        if (nodeId && hedef.nodeId === null) {
          hedef.nodeId = nodeId;
          nodeIndeksi.set(nodeId, hedef);
        }
        if (ownerType !== 'Unknown' && hedef.ownerType === 'Unknown') hedef.ownerType = ownerType;
      } else {
        const isArchived = Boolean(ham.archived ?? ham.isArchived);
        hedef = {
          id: nodeId ? `gh:${nodeId}` : `gh-name:${normAd}`,
          nodeId,
          fullName,
          normalizedFullName: normAd,
          owner,
          ownerType,
          roles: new Set(),
          viewerPermission: yetki,
          localPath: null,
          cloneState: 'remote',
          suggestedState: 'beklemede',
          pushedAt: ham.pushed_at ?? ham.pushedAt ?? null,
          observedAt: gozlemMs,
          isFork: Boolean(ham.fork ?? ham.isFork),
          parentRepo,
          isArchived,
          isPrivate: Boolean(ham.private ?? ham.isPrivate),
          language: ham.language ?? null,
          aliases: new Set(),
          sourceScopes: new Set(),
          durumOverride: null,
          kurumOverride: null,
          accessUnverified: false,
          buSenkrondaGoruldu: true,
        };
        kaydet(hedef);
      }

      hedef.buSenkrondaGoruldu = true;
      hedef.accessUnverified = false;
      hedef.observedAt = gozlemMs;
      if (ham.pushed_at !== undefined || ham.pushedAt !== undefined) hedef.pushedAt = ham.pushed_at ?? ham.pushedAt ?? hedef.pushedAt;
      if (ham.archived !== undefined || ham.isArchived !== undefined) hedef.isArchived = Boolean(ham.archived ?? ham.isArchived);
      if (ham.fork !== undefined || ham.isFork !== undefined) hedef.isFork = Boolean(ham.fork ?? ham.isFork);
      if (ham.private !== undefined || ham.isPrivate !== undefined) hedef.isPrivate = Boolean(ham.private ?? ham.isPrivate);
      if (ham.language !== undefined) hedef.language = ham.language;
      if (parentRepo !== null) hedef.parentRepo = parentRepo;
      hedef.viewerPermission = dahaYuksekYetki(hedef.viewerPermission, yetki);

      if (parti.rolIpucu) hedef.roles.add(parti.rolIpucu);
      else if (parti.rolTuretme !== false) {
        if (hesapKucuk && owner.toLowerCase() === hesapKucuk) hedef.roles.add('owner');
        else if (ownerType === 'Organization') hedef.roles.add('org_member');
      }
      if (parti.kapsam) hedef.sourceScopes.add(parti.kapsam);
    }
  }

  let dogrulanamayan = 0;
  for (const k of kayitlar) {
    if (!k.buSenkrondaGoruldu) {
      k.accessUnverified = true;
      dogrulanamayan++;
    }
  }

  const kapsam: KapsamDurumu = hatalar.length > 0 ? 'partial' : dogrulanamayan > 0 ? 'reconcile_needed' : 'complete';
  const affiliation: AffiliationSayilari = {
    owner: kayitlar.filter((k) => k.roles.has('owner')).length,
    orgMember: kayitlar.filter((k) => k.roles.has('org_member')).length,
    collaborator: kayitlar.filter((k) => k.roles.has('collaborator')).length,
    contributor: kayitlar.filter((k) => k.roles.has('contributor')).length,
  };
  const nonFork = kayitlar.filter((k) => !k.isFork).length;
  const fork = kayitlar.length - nonFork;
  const arsivliGithub = kayitlar.filter((k) => k.isArchived).length;
  const ortusmeSayisi = kayitlar.filter(
    (k) => (['owner', 'org_member', 'collaborator'] as const).filter((r) => k.roles.has(r)).length > 1,
  ).length;
  const hamToplam =
    (girdi.hamAffiliation?.owner ?? affiliation.owner) +
    (girdi.hamAffiliation?.orgMember ?? affiliation.orgMember) +
    (girdi.hamAffiliation?.collaborator ?? affiliation.collaborator);

  const kapsamFarki = kapsamFarkiHesapla({
    hamToplam,
    tekilToplam: kayitlar.length,
    nonForkToplam: nonFork,
    forkToplam: fork,
    ortusmeSayisi,
    fark: hamToplam - kayitlar.length,
  });

  const ciktiKayitlari: MevcutRepoKaydi[] = kayitlar.map((k) => ({
    id: k.id, nodeId: k.nodeId, fullName: k.fullName, normalizedFullName: k.normalizedFullName,
    owner: k.owner, roles: [...k.roles].sort(), viewerPermission: k.viewerPermission,
    localPath: k.localPath, cloneState: k.cloneState, suggestedState: k.suggestedState,
    pushedAt: k.pushedAt, observedAt: k.observedAt,
    coverage: k.accessUnverified ? 'unverified' : kapsam,
    metadata: {
      ownerType: k.ownerType, isFork: k.isFork, parentRepo: k.parentRepo,
      isArchived: k.isArchived, isPrivate: k.isPrivate, language: k.language,
      aliases: [...k.aliases].sort(), sourceScopes: [...k.sourceScopes].sort(),
      accessUnverified: k.accessUnverified,
      ...(k.durumOverride ? { durumOverride: k.durumOverride } : {}),
      ...(k.kurumOverride ? { kurumOverride: k.kurumOverride } : {}),
    },
  }));

  return {
    kapsam,
    kayitlar: ciktiKayitlari,
    kapsamFarki,
    istatistik: {
      toplamTekil: kayitlar.length,
      nonFork,
      fork,
      arsivliGithub,
      yinelenme,
      yeniAdlandirma,
      dogrulanamayan,
      hataSayisi: hatalar.length,
      affiliation,
    },
  };
}

export function kapsamFarkiHesapla(g: {
  hamToplam: number;
  tekilToplam: number;
  nonForkToplam: number;
  forkToplam: number;
  ortusmeSayisi: number;
  fark?: number;
}): KapsamFarki {
  const fark = g.fark ?? g.hamToplam - g.tekilToplam;
  const parcalar: string[] = [];
  if (g.ortusmeSayisi > 0) parcalar.push(`${g.ortusmeSayisi} rol örtüşmesi`);
  if (g.forkToplam > 0) parcalar.push(`${g.forkToplam} fork`);
  const detay = parcalar.length > 0 ? ` (${parcalar.join(', ')})` : '';
  return {
    hamToplam: g.hamToplam,
    tekilToplam: g.tekilToplam,
    nonForkToplam: g.nonForkToplam,
    forkToplam: g.forkToplam,
    ortusmeSayisi: g.ortusmeSayisi,
    fark,
    aciklama: `Ham ${g.hamToplam} → ${g.tekilToplam} tekil, ${g.nonForkToplam} non-fork${detay}`,
  };
}

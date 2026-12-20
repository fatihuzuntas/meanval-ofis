// Yerel remote eşleştirme, kurum önerisi (v4 §26.3) ve sahip/rol/katkı rozeti üretimi (plan §22.3-§22.4).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ATANMAMIS_KURUM_ROZETI,
  type DurumKaynagi,
  type EnvanterDurumu,
  type KatkiKaydi,
  type KurumEslemeKaynagi,
  type OfisYaml,
  type RepoKarti,
  type RepoRolu,
  type RepoRozetleri,
} from '@ofis/contracts';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';
import { surecOrtami } from '../surec/ortam.js';
import type { MevcutRepoKaydi } from './tekillestir.js';

const execFileAsync = promisify(execFile);

export type GitRemoteOkuyucu = (klasorYolu: string) => Promise<string | null>;

/**
 * GitHub remote URL'sini `owner/repo` küçük harfli canonical biçimine indirger.
 * SSH yapılandırması takma adları (`github-ark`, `github.com-ark`; çok hesaplı kurulum) GitHub sayılır;
 * noktalı ek (`github-x.sirket.com`, kurumsal sunucu) ve GitHub dışı URL'ler için `null` döner.
 */
export function canonicalGithubRemote(url: string | null | undefined): string | null {
  if (!url) return null;
  const temiz = url.trim();
  const httpsEslesme = /^https?:\/\/(?:[^@\s/]+@)?github\.com\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(temiz);
  if (httpsEslesme) return `${httpsEslesme[1]}/${httpsEslesme[2]}`.toLowerCase();
  const sshEslesme = /^(?:ssh:\/\/)?git@github(?:\.com)?(?:-[A-Za-z0-9_-]+)?[:/]([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(temiz);
  if (sshEslesme) return `${sshEslesme[1]}/${sshEslesme[2]}`.toLowerCase();
  return null;
}

/** SSH takma adının çözüldüğü gerçek ana makine (`ssh -G`: bağlanmaz, yalnız yapılandırmayı çözer). */
export type TakmaAdCozucu = (takmaAd: string) => Promise<string | null>;

const GITHUB_SSH_HOSTLARI: ReadonlySet<string> = new Set(['github.com', 'ssh.github.com']);
const TAKMA_AD = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** `ssh -G` çıktısındaki `hostname` (küçük harf); yoksa null. */
export function sshCiktisiHostu(cikti: string): string | null {
  return /^hostname\s+(\S+)\s*$/m.exec(cikti)?.[1]?.toLowerCase() ?? null;
}

/** Verilen çalıştırıcıyla `ssh -G <takma ad>` (klon ve envanter aynı çözümü kullanır). */
export function sshTakmaAdCozucu(calistir: KomutCalistirici): TakmaAdCozucu {
  return async (ad) => {
    if (!TAKMA_AD.test(ad)) return null;
    const { kod, cikti } = await calistir('/usr/bin/ssh', ['-G', ad]);
    return kod === 0 ? sshCiktisiHostu(cikti) : null;
  };
}

export const varsayilanTakmaAdCozucu: TakmaAdCozucu = (ad) =>
  sshTakmaAdCozucu(varsayilanCalistirici(surecOrtami(process.env), 5_000))(ad);

/**
 * Doğrulanmış GitHub kimliği (bulgu 8): `github.com` remote doğrudan; SSH takma adı (`github-ark`)
 * yalnız `ssh -G` ile GitHub hostuna çözüldüğü kanıtlanırsa. Adın `github-` ile başlaması kanıt değildir.
 */
export async function dogrulanmisGithubRemote(url: string | null | undefined, coz: TakmaAdCozucu): Promise<string | null> {
  const kimlik = canonicalGithubRemote(url);
  if (kimlik === null || !url) return null;
  const host = /^(?:ssh:\/\/)?git@([^:/\s]+)[:/]/i.exec(url.trim())?.[1]?.toLowerCase();
  if (host === undefined || host === 'github.com') return kimlik;
  const hedef = await coz(host).catch(() => null);
  return hedef !== null && GITHUB_SSH_HOSTLARI.has(hedef) ? kimlik : null;
}

/** Salt-okuma `git remote get-url origin` çalıştırır (yazma veya ağ yok). */
export async function varsayilanGitRemoteOku(klasorYolu: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', klasorYolu, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      timeout: 5000,
      env: surecOrtami(process.env),
      windowsHide: true,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export interface YerelProjeEslesmesi {
  projeId: string;
  yol: string | null;
  kurumId: string;
  durum: EnvanterDurumu | null;
}

/**
 * `ofis.yaml` projelerini canonical `owner/repo` anahtarına eşler:
 * 1) Açık `proje.repoId` alanı (birincil, kesin)
 * 2) `proje.yol` varsa salt-okuma `git remote get-url origin` (kanıtlı; SSH takma adı `ssh -G` ile doğrulanır)
 * Ad benzerliği eşleştirme için KULLANILMAZ (plan §22.2, `selvi-kopya` Selvi yerine konmaz).
 */
export async function yerelProjeHaritasiKur(
  yaml: OfisYaml | null | undefined,
  remoteOku: GitRemoteOkuyucu = varsayilanGitRemoteOku,
  takmaAdCoz: TakmaAdCozucu = varsayilanTakmaAdCozucu,
): Promise<Map<string, YerelProjeEslesmesi>> {
  const harita = new Map<string, YerelProjeEslesmesi>();
  if (!yaml?.projeler) return harita;
  for (const [projeId, proje] of Object.entries(yaml.projeler)) {
    let normRepo: string | null = null;
    if (typeof proje.repoId === 'string') {
      const kimlik = proje.repoId.trim();
      normRepo = kimlik.includes('/') ? kimlik.toLowerCase() : kimlik;
    } else if (proje.repoId !== null && proje.yol) {
      normRepo = await dogrulanmisGithubRemote(await remoteOku(proje.yol), takmaAdCoz);
    }
    if (normRepo && !harita.has(normRepo)) {
      harita.set(normRepo, {
        projeId,
        yol: proje.yol ?? null,
        kurumId: proje.kurum,
        durum: proje.durum ?? 'beklemede',
      });
    }
  }
  return harita;
}

export function projeEslemeKur(kayitlar: readonly MevcutRepoKaydi[], harita: ReadonlyMap<string, YerelProjeEslesmesi>) {
  const guncelAdlar = new Set(kayitlar.map((k) => k.normalizedFullName));
  return (k: MevcutRepoKaydi): YerelProjeEslesmesi | undefined => {
    const kesin = harita.get(k.id) ?? (k.nodeId ? harita.get(k.nodeId) : undefined) ?? harita.get(k.normalizedFullName);
    if (kesin) return kesin;
    for (const ad of k.metadata.aliases) {
      const norm = ad.toLowerCase();
      if (!guncelAdlar.has(norm) && harita.has(norm)) return harita.get(norm);
    }
    return undefined;
  };
}

export interface KurumOnerisiSonucu {
  kurumId: string | null;
  kaynak: KurumEslemeKaynagi;
  etiket: string;
}

/**
 * Kurum önerisi ve çözümü (v4 §26.3):
 * 1) Yerel proje YAML'daysa → proje.kurum (`yaml`)
 * 2) Uzak repoda kullanıcı elle override girdiyse → `metadata.kurumOverride` (`override`)
 * 3) `kurumlar.<id>.github.repolar` tam eşleşmesi (yalnız tek kurum eşleşirse) → `oneri`
 * 4) `kurumlar.<id>.github.sahipler` (yalnız tek etkin kurum eşleşirse) → `oneri`
 *    (Çoklu projeli şahıs sahibi `ornek-gelistirici` `sahipler` listesine konmaz; repolarla eşlenir.)
 * 5) Eşleşme yoksa → `atanmamis`, "Atanmamış" rozeti.
 */
export function kurumOner(
  kayit: MevcutRepoKaydi,
  yaml: OfisYaml | null | undefined,
  yerel: YerelProjeEslesmesi | undefined,
): KurumOnerisiSonucu {
  const kurumAdi = (id: string): string => yaml?.kurumlar[id]?.ad ?? id;

  if (yerel) {
    return { kurumId: yerel.kurumId, kaynak: 'yaml', etiket: kurumAdi(yerel.kurumId) };
  }
  const override = kayit.metadata.kurumOverride;
  if (override && (!yaml || (Object.hasOwn(yaml.kurumlar, override) && yaml.kurumlar[override]?.arsiv !== true))) {
    return { kurumId: override, kaynak: 'override', etiket: kurumAdi(override) };
  }
  if (yaml) {
    const norm = kayit.normalizedFullName;
    const sahipKucuk = kayit.owner.toLowerCase();
    const etkinKurumlar = Object.entries(yaml.kurumlar).filter(([, k]) => k.arsiv !== true);

    const repoEslesen = etkinKurumlar.filter(([, k]) =>
      k.github?.repolar?.some((r) => r.trim().toLowerCase() === norm),
    );
    if (repoEslesen.length === 1) {
      const [id] = repoEslesen[0]!;
      return { kurumId: id, kaynak: 'oneri', etiket: `${kurumAdi(id)} (öneri)` };
    }

    const sahipEslesen = etkinKurumlar.filter(([, k]) =>
      k.github?.sahipler?.some((s) => s.trim().toLowerCase() === sahipKucuk),
    );
    if (sahipEslesen.length === 1) {
      const [id] = sahipEslesen[0]!;
      return { kurumId: id, kaynak: 'oneri', etiket: `${kurumAdi(id)} (öneri)` };
    }
  }
  return { kurumId: null, kaynak: 'atanmamis', etiket: ATANMAMIS_KURUM_ROZETI };
}

export function rolEtiketiUret(roles: readonly RepoRolu[], ownerType: MevcutRepoKaydi['metadata']['ownerType']): string {
  if (roles.includes('owner')) return 'sahip';
  if (roles.includes('org_member') && roles.includes('collaborator')) return 'org üyesi · collaborator';
  if (roles.includes('org_member')) return 'org üyesi';
  if (roles.includes('collaborator')) return 'collaborator';
  if (roles.includes('contributor')) return 'katkı';
  return ownerType === 'Organization' ? 'org üyesi' : 'üye';
}

const KATKI_TAMLIK_SIRASI: Record<KatkiKaydi['completeness'], number> = {
  complete: 3, window_limited: 2, restricted_private: 1, partial: 0,
};

export function guncelKatkilariSec(katkilar: readonly KatkiKaydi[]): KatkiKaydi[] {
  const sirali = katkilar.toSorted((a, b) => b.observedAt - a.observedAt ||
    KATKI_TAMLIK_SIRASI[b.completeness] - KATKI_TAMLIK_SIRASI[a.completeness] ||
    Number(b.mergedCount !== null) - Number(a.mergedCount !== null));
  const hesap = sirali[0]?.actor.toLowerCase();
  const kendi = sirali.filter((k) => k.actor.toLowerCase() === hesap);
  return (['commit', 'pr'] as const).flatMap((tur) => {
    const ilk = kendi.find((k) => k.kind === tur);
    return ilk ? kendi.filter((k) => k.kind === tur && k.observedAt === ilk.observedAt && k.source === ilk.source) : [];
  });
}

export function katkiEtiketiUret(katkilar: readonly KatkiKaydi[]): string | null {
  let toplamCommit = 0;
  let toplamPr = 0;
  let birlesenPr = 0;
  let kisitli = false;
  for (const k of guncelKatkilariSec(katkilar)) {
    if (k.kind === 'commit') toplamCommit += k.count;
    else {
      toplamPr += k.count;
      birlesenPr += k.mergedCount ?? 0;
    }
    if (k.completeness === 'restricted_private' || k.completeness === 'partial') kisitli = true;
  }
  const parcalar: string[] = [];
  if (toplamCommit > 0) parcalar.push(`${toplamCommit} commit`);
  if (toplamPr > 0) {
    parcalar.push(birlesenPr > 0 ? `${toplamPr} PR (${birlesenPr} merged)` : `${toplamPr} PR`);
  }
  if (parcalar.length === 0) return null;
  const pencere = kisitli ? 'dönem (kısmi)' : 'dönem';
  return `${pencere}: ${parcalar.join(' · ')}`;
}

export function katkiSatirEtiketi(k: {
  kind: 'commit' | 'pr';
  count: number;
  mergedCount: number | null;
  windowStart: string;
  windowEnd: string;
  completeness: string;
}): string {
  const aralik = `${k.windowStart.slice(0, 10)}..${k.windowEnd.slice(0, 10)}`;
  const kisitNotu = k.completeness === 'restricted_private' ? ' (özel kısıtlı)' : '';
  if (k.kind === 'pr') {
    const birlesen = k.mergedCount !== null ? ` (${k.mergedCount} merged)` : '';
    return `${aralik}: ${k.count} PR${birlesen}${kisitNotu}`;
  }
  return `${aralik}: ${k.count} commit${kisitNotu}`;
}

export function repoKartiOlustur(sec: {
  kayit: MevcutRepoKaydi;
  katkilar: readonly KatkiKaydi[];
  yaml: OfisYaml | null | undefined;
  yerel: YerelProjeEslesmesi | undefined;
  hesap: string | null;
}): RepoKarti {
  const { kayit, yaml, yerel, hesap } = sec;
  const katkilar = hesap === null ? sec.katkilar : sec.katkilar.filter((k) => k.actor.toLowerCase() === hesap.toLowerCase());
  const kurum = kurumOner(kayit, yaml, yerel);
  const localPath = yerel?.yol ?? kayit.localPath;
  const cloneState = yerel?.yol ? 'local' : kayit.cloneState;
  const yerlesim = cloneState === 'local' && localPath ? 'yerel' : 'uzak';

  let effectiveState: EnvanterDurumu = kayit.suggestedState;
  let stateSource: DurumKaynagi = 'suggested';
  if (yerel?.durum) {
    effectiveState = yerel.durum;
    stateSource = 'yaml';
  } else if (kayit.metadata.durumOverride) {
    effectiveState = kayit.metadata.durumOverride;
    stateSource = 'override';
  }

  const rolEtiketi = rolEtiketiUret(kayit.roles, kayit.metadata.ownerType);
  const kendiSahibiMi =
    kayit.roles.includes('owner') ||
    (hesap !== null && kayit.owner.toLowerCase() === hesap.toLowerCase());
  const rozetler: RepoRozetleri = {
    sahiplik: `${kayit.owner} / ${rolEtiketi}`,
    rolEtiketi,
    kendiSahibiMi,
    yerlesim,
    kurumEtiketi: kurum.etiket,
    katkiEtiketi: katkiEtiketiUret(katkilar),
    erisimDogrulanamadi: kayit.metadata.accessUnverified,
  };

  return {
    id: kayit.id,
    nodeId: kayit.nodeId,
    fullName: kayit.fullName,
    normalizedFullName: kayit.normalizedFullName,
    owner: kayit.owner,
    ownerType: kayit.metadata.ownerType,
    roles: kayit.roles,
    viewerPermission: kayit.viewerPermission,
    isFork: kayit.metadata.isFork,
    parentRepo: kayit.metadata.parentRepo,
    isArchived: kayit.metadata.isArchived,
    isPrivate: kayit.metadata.isPrivate,
    language: kayit.metadata.language,
    pushedAt: kayit.pushedAt,
    localPath,
    projeId: yerel?.projeId ?? null,
    cloneState,
    suggestedState: kayit.suggestedState,
    effectiveState,
    stateSource,
    kurumId: kurum.kurumId,
    kurumKaynagi: kurum.kaynak,
    observedAt: kayit.observedAt,
    coverage: kayit.coverage,
    accessUnverified: kayit.metadata.accessUnverified,
    aliases: kayit.metadata.aliases,
    sourceScopes: kayit.metadata.sourceScopes,
    katkilar: [...katkilar],
    rozetler,
  };
}

// İki katmanlı GitHub katkı toplama boru hattı (plan §22.2-§22.3, S8 §4).
// 1) GraphQL `viewer.contributionsCollection` (1 yıl pencere sınırı + restrictedContributionsCount tespiti)
// 2) GraphQL `viewer.repositoriesContributedTo` (başka-sahip özel + harici açık repolar)
// 3) Özel katkı kısıtlıysa veya başka-sahip repolar için REST commit/PR arama (1000 tavanında tarih dilimleme)
import type { KatkiTamlik, KatkiTuru, SenkronHatasi } from '@ofis/contracts';
import type { GhIstemcisi } from './ghIstemci.js';
import type { HamGithubRepo } from './tekillestir.js';
import { eksikCommitleriTopla, gqlRepoCoz, katkidaBulunulanRepolar } from './katkiKapsami.js';

export interface HamKatkiKaydi {
  repoFullName: string;
  repoNodeId: string | null;
  actor: string;
  kind: KatkiTuru;
  count: number;
  mergedCount: number | null;
  windowStart: string;
  windowEnd: string;
  source: string;
  completeness: KatkiTamlik;
}

export interface KatkiToplamaSonucu {
  kesfedilenRepolar: HamGithubRepo[];
  katkilar: HamKatkiKaydi[];
  hatalar: SenkronHatasi[];
  ozelKatkiKisitli: boolean;
  kisitliKatkiSayisi: number;
}

export interface TarihPenceresi {
  baslangic: string;
  bitis: string;
}

const KATKI_KOLEKSIYON_SORGUSU = `query($from: DateTime, $to: DateTime) {
  viewer {
    login
    contributionsCollection(from: $from, to: $to) {
      startedAt
      endedAt
      hasAnyRestrictedContributions
      restrictedContributionsCount
      commitContributionsByRepository(maxRepositories: 100) {
        contributions { totalCount }
        repository {
          id nameWithOwner owner { login __typename }
          viewerPermission isPrivate isFork isArchived pushedAt
        }
      }
      pullRequestContributionsByRepository(maxRepositories: 100) {
        contributions { totalCount }
        repository {
          id nameWithOwner owner { login __typename }
          viewerPermission isPrivate isFork isArchived pushedAt
        }
      }
    }
  }
}`;

const BIR_YIL_MS = 365 * 24 * 60 * 60 * 1000;
const ARAMA_TAVANI = 1000;

/**
 * GitHub `contributionsCollection` 1 yıl sınırı (S8 §4) nedeniyle daha uzun aralığı
 * <= 365 günlük dilimlere böler.
 */
export function birYillikPencerelereBol(baslangicIso: string, bitisIso: string): TarihPenceresi[] {
  const basMs = Date.parse(baslangicIso);
  const bitMs = Date.parse(bitisIso);
  if (!Number.isFinite(basMs) || !Number.isFinite(bitMs) || bitMs <= basMs) {
    return [{ baslangic: baslangicIso, bitis: bitisIso }];
  }
  const sonuc: TarihPenceresi[] = [];
  let imlec = basMs;
  while (imlec < bitMs) {
    const sonraki = Math.min(imlec + BIR_YIL_MS, bitMs);
    sonuc.push({
      baslangic: new Date(imlec).toISOString(),
      bitis: new Date(sonraki).toISOString(),
    });
    imlec = sonraki;
  }
  return sonuc;
}

/** İki tarih arasını (YYYY-MM-DD) ortadan ikiye böler (arama 1000 sonuç tavanı için). */
export function tarihAraliginiBol(basGun: string, bitGun: string): [TarihPenceresi, TarihPenceresi] | null {
  const basMs = Date.parse(`${basGun}T00:00:00Z`);
  const bitMs = Date.parse(`${bitGun}T00:00:00Z`);
  if (!Number.isFinite(basMs) || !Number.isFinite(bitMs)) return null;
  const gunFarki = Math.floor((bitMs - basMs) / 86_400_000);
  if (gunFarki < 1) return null;
  const ortaMs = basMs + Math.floor(gunFarki / 2) * 86_400_000;
  const sonrakiMs = ortaMs + 86_400_000;
  return [
    { baslangic: basGun, bitis: new Date(ortaMs).toISOString().slice(0, 10) },
    { baslangic: new Date(sonrakiMs).toISOString().slice(0, 10), bitis: bitGun },
  ];
}

export async function katkilariTopla(sec: {
  istemci: GhIstemcisi;
  hesap: string;
  baslangicIso: string;
  bitisIso: string;
  saat?: () => number;
  aramaOzelAktif?: boolean;
}): Promise<KatkiToplamaSonucu> {
  const saat = sec.saat ?? Date.now;
  const kesfedilenRepolar: HamGithubRepo[] = [];
  const katkilar: HamKatkiKaydi[] = [];
  const hatalar: SenkronHatasi[] = [];
  const kapsam = 'graphql:contributionsCollection';
  let hesap = sec.hesap;
  let ozelKatkiKisitli = false;
  let kisitliKatkiSayisi = 0;

  // 1. contributionsCollection (1 yıl sınırına uygun dilimlerle)
  const pencereler = birYillikPencerelereBol(sec.baslangicIso, sec.bitisIso);
  for (const pencere of pencereler) {
    const res = await sec.istemci.graphql(KATKI_KOLEKSIYON_SORGUSU, {
      from: pencere.baslangic,
      to: pencere.bitis,
    });
    if (!res.ok) {
      hatalar.push({
        kapsam,
        kod: res.kod,
        httpDurum: res.httpDurum,
        mesaj: res.mesaj,
        zamanMs: saat(),
      });
      continue;
    }
    const viewer = (res.data as { viewer?: Record<string, unknown> } | null)?.viewer;
    const cc = viewer?.['contributionsCollection'] as Record<string, unknown> | undefined;
    const login = viewer?.['login'];
    if (typeof login === 'string' && hesap !== 'viewer' && hesap.toLowerCase() !== login.toLowerCase()) {
      hatalar.push({ kapsam, kod: 'kimlik', httpDurum: null, mesaj: 'GitHub katkı hesabı eşleşmiyor', zamanMs: saat() });
      return { kesfedilenRepolar: [], katkilar: [], hatalar, ozelKatkiKisitli, kisitliKatkiSayisi };
    }
    if (typeof login === 'string') hesap = login;
    if (!cc || res.errors?.length || hesap === 'viewer') {
      hatalar.push({ kapsam, kod: 'gecersiz_yanit', httpDurum: null, mesaj: 'Katkı koleksiyonu eksik', zamanMs: saat() });
      if (!cc || hesap === 'viewer') continue;
    }

    const kisitliSayi = typeof cc['restrictedContributionsCount'] === 'number' ? cc['restrictedContributionsCount'] : 0;
    const kisitli = Boolean(cc['hasAnyRestrictedContributions']) || kisitliSayi > 0;
    if (kisitli) {
      ozelKatkiKisitli = true;
      kisitliKatkiSayisi += kisitliSayi;
    }
    const tamlik: KatkiTamlik = res.errors?.length ? 'partial' : kisitli ? 'restricted_private' : 'window_limited';
    const wStart = typeof cc['startedAt'] === 'string' ? cc['startedAt'] : pencere.baslangic;
    const wEnd = typeof cc['endedAt'] === 'string' ? cc['endedAt'] : pencere.bitis;

    const commitList = Array.isArray(cc['commitContributionsByRepository'])
      ? (cc['commitContributionsByRepository'] as Array<Record<string, unknown>>)
      : [];
    for (const oge of commitList) {
      const repo = gqlRepoCoz(oge['repository']);
      const sayi = Number((oge['contributions'] as { totalCount?: unknown } | undefined)?.totalCount ?? 0);
      if (!repo || !Number.isSafeInteger(sayi) || sayi <= 0) continue;
      kesfedilenRepolar.push(repo);
      katkilar.push({
        repoFullName: repo.full_name ?? '',
        repoNodeId: repo.node_id ?? null,
        actor: hesap,
        kind: 'commit',
        count: sayi,
        mergedCount: null,
        windowStart: wStart,
        windowEnd: wEnd,
        source: 'graphql:contributionsCollection',
        completeness: tamlik,
      });
    }

    const prList = Array.isArray(cc['pullRequestContributionsByRepository'])
      ? (cc['pullRequestContributionsByRepository'] as Array<Record<string, unknown>>)
      : [];
    for (const oge of prList) {
      const repo = gqlRepoCoz(oge['repository']);
      const sayi = Number((oge['contributions'] as { totalCount?: unknown } | undefined)?.totalCount ?? 0);
      if (!repo || !Number.isSafeInteger(sayi) || sayi <= 0) continue;
      kesfedilenRepolar.push(repo);
      katkilar.push({
        repoFullName: repo.full_name ?? '',
        repoNodeId: repo.node_id ?? null,
        actor: hesap,
        kind: 'pr',
        count: sayi,
        mergedCount: null,
        windowStart: wStart,
        windowEnd: wEnd,
        source: 'graphql:contributionsCollection',
        completeness: tamlik,
      });
    }
  }

  const katkidaBulunulanlar = await katkidaBulunulanRepolar(sec.istemci, hesap, hatalar, saat);
  kesfedilenRepolar.push(...katkidaBulunulanlar);

  // 3. Özel katkılar kısıtlıysa başka-sahip commit/PR sayıları için tarih dilimli REST arama
  if (ozelKatkiKisitli && sec.aramaOzelAktif !== false && hesap !== 'viewer') {
    const bilinen = new Set(katkilar.filter((k) => k.kind === 'commit' && k.completeness === 'window_limited')
      .map((k) => k.repoFullName.toLowerCase()));
    const eksikler = katkidaBulunulanlar.filter((r) => r.full_name && !bilinen.has(r.full_name.toLowerCase()));
    await eksikCommitleriTopla({ ...sec, hesap, repolar: eksikler, hatalar, katkilar, saat });
    const basGun = sec.baslangicIso.slice(0, 10);
    const bitGun = sec.bitisIso.slice(0, 10);
    await aramaIleKatkiTopla({
      istemci: sec.istemci,
      hesap,
      tur: 'pr',
      basGun,
      bitGun,
      katkilar,
      hatalar,
      saat,
      derinlik: 0,
    });
  }

  return { kesfedilenRepolar, katkilar, hatalar, ozelKatkiKisitli, kisitliKatkiSayisi };
}

async function aramaIleKatkiTopla(sec: {
  istemci: GhIstemcisi;
  hesap: string;
  tur: 'pr';
  basGun: string;
  bitGun: string;
  katkilar: HamKatkiKaydi[];
  hatalar: SenkronHatasi[];
  saat: () => number;
  derinlik: number;
}): Promise<void> {
  const q = encodeURIComponent(`type:pr author:${sec.hesap} -user:${sec.hesap} created:${sec.basGun}..${sec.bitGun}`);
  const res = await sec.istemci.apiSayfali(`search/issues?q=${q}&per_page=100`);
  if (!res.ok) {
    sec.hatalar.push({
      kapsam: 'search:issues',
      kod: res.kod,
      httpDurum: res.httpDurum,
      mesaj: res.mesaj,
      zamanMs: sec.saat(),
    });
    return;
  }
  const ilkSayfa = res.sayfalar[0]?.[0] as { total_count?: number; incomplete_results?: boolean } | undefined;
  const toplam = typeof ilkSayfa?.total_count === 'number' ? ilkSayfa.total_count : 0;
  const kesik = toplam > ARAMA_TAVANI || ilkSayfa?.incomplete_results === true;
  if (kesik && sec.derinlik < 4) {
    const bolunen = tarihAraliginiBol(sec.basGun, sec.bitGun);
    if (bolunen) {
      await aramaIleKatkiTopla({ ...sec, basGun: bolunen[0].baslangic, bitGun: bolunen[0].bitis, derinlik: sec.derinlik + 1 });
      await aramaIleKatkiTopla({ ...sec, basGun: bolunen[1].baslangic, bitGun: bolunen[1].bitis, derinlik: sec.derinlik + 1 });
      return;
    }
  }

  const sayac = new Map<string, { toplam: number; birlesen: number }>();
  let gozlenen = 0;
  for (const parca of res.ogeler) {
    const kapsayici = parca as { items?: unknown[] } | null;
    const ogeler = Array.isArray(kapsayici?.items) ? kapsayici.items : [];
    for (const oge of ogeler) {
      const pr = oge as { repository_url?: string; pull_request?: { merged_at?: string | null } } | null;
      const fullName = repoUrlAdCoz(pr?.repository_url);
      if (!fullName) continue;
      gozlenen++;
      const mevcut = sayac.get(fullName) ?? { toplam: 0, birlesen: 0 };
      mevcut.toplam += 1;
      if (pr?.pull_request?.merged_at) mevcut.birlesen += 1;
      sayac.set(fullName, mevcut);
    }
  }

  const eksik = kesik || typeof ilkSayfa?.total_count !== 'number' || toplam !== gozlenen;
  if (eksik) sec.hatalar.push({ kapsam: 'search:issues', kod: 'gecersiz_yanit', httpDurum: null,
    mesaj: 'PR katkı araması eksik', zamanMs: sec.saat() });
  const tamlik: KatkiTamlik = eksik ? 'partial' : 'window_limited';
  for (const [repoFullName, d] of sayac.entries()) {
    sec.katkilar.push({
      repoFullName,
      repoNodeId: null,
      actor: sec.hesap,
      kind: 'pr',
      count: d.toplam,
      mergedCount: d.birlesen,
      windowStart: `${sec.basGun}T00:00:00Z`,
      windowEnd: `${sec.bitGun}T23:59:59Z`,
      source: 'rest:search_issues',
      completeness: tamlik,
    });
  }
}

function repoUrlAdCoz(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = /\/repos\/([^/]+\/[^/]+)$/i.exec(url);
  return m?.[1] ?? null;
}

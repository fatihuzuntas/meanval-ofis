import { RepoKimligiSemasi, type PanoCanli, type PanoKlasorDurumu, type ProjeDurumu, type ProjePanoSonucu, type RepoKarti } from '@ofis/contracts';

export const DURUM_ADLARI: Record<ProjeDurumu, string> = {
  aktif: 'Aktif', gecici: 'Geçici', beklemede: 'Beklemede', arsiv: 'Arşiv',
};

export interface PanoKarti {
  id: string;
  projeId: string | null;
  ad: string;
  kurumId: string | null;
  durum: ProjeDurumu | 'haric';
  yerel: boolean;
  repo: string | null;
  envanter: RepoKarti | null;
  tasinabilir: boolean;
  hassas: boolean;
  gitYok: boolean;
  sonCommit: number | null;
  geciciBitis: string | null;
  /** Host panosundan canlı/demo/Coolify satırı; envanter kartında ve eski host yanıtında null. */
  canli: PanoCanli | null;
  /** Çözümlenmiş klasör yolu; envanter kartında ve kayıt modunda yok/null. */
  yol?: string | null | undefined;
  klasorDurumu?: PanoKlasorDurumu | undefined;
  /** Projenin bağlı Coolify paneli ve kurumundaki seçenekler; kayıt modunda/eski hostta yok. */
  coolifyPanel?: string | null | undefined;
  coolifySecenekleri?: string[] | undefined;
  coolifyUygulamaVar?: boolean | undefined;
  coolifyUygulamaAd?: string | null | undefined;
}

export function kartlariBirlestir(pano: ProjePanoSonucu | null, repolar: readonly RepoKarti[], gizli: boolean): PanoKarti[] {
  const projeler = pano?.projeler ?? [];
  const eslenen = new Set<string>();
  const kimlikler = new Set(projeler.map(p => p.id));
  const repolarProjeId = new Map(repolar.filter(r => r.projeId !== null).map(r => [r.projeId, r]));
  const repolarAd = new Map(repolar.map(r => [r.normalizedFullName, r]));
  const kartlar: PanoKarti[] = projeler.map(p => {
    const r = gizli ? null : repolarProjeId.get(p.id) ?? repolarAd.get(p.repo?.toLowerCase() ?? '') ?? null;
    if (r) eslenen.add(r.id);
    const repo = RepoKimligiSemasi.safeParse(r?.fullName ?? p.repo);
    return {
      ...p, projeId: gizli ? null : p.id, yerel: p.yerel || r?.rozetler.yerlesim === 'yerel',
      repo: !gizli && repo.success ? repo.data : null, envanter: r, tasinabilir: !gizli, canli: p.canli ?? null,
    };
  });
  for (const r of repolar) {
    if (eslenen.has(r.id) || (gizli && pano !== null && r.projeId !== null)) continue;
    const repo = RepoKimligiSemasi.safeParse(r.fullName);
    const id = repo.success ? `github-${repo.data.toLowerCase().replace('/', '.')}` : null;
    kartlar.push({
      id: `envanter:${r.id}`, projeId: gizli || (id !== null && kimlikler.has(id)) ? null : (r.projeId ?? id),
      ad: r.fullName, kurumId: r.kurumId, durum: r.effectiveState, yerel: r.rozetler.yerlesim === 'yerel',
      repo: !gizli && repo.success ? repo.data : null, envanter: r, tasinabilir: false,
      hassas: false, gitYok: false, sonCommit: null, geciciBitis: null, canli: null,
    });
  }
  return kartlar;
}

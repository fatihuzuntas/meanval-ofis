import type {
  OfisYaml, PanoCanli, PanoKlasorDurumu, ProjePanoSonucu, ProjeTanimi, YasamIpucu,
} from '@ofis/contracts';
import type { GitGozlemi } from './git.js';
import { projeDurumu } from './kurallar.js';

// Projenin kurumuna ait paneller (yasam/canli.ts kuralı: panel.kurum === proje.kurum).
function coolifySecenekleri(ayar: OfisYaml | null, kurum: string): string[] {
  return (ayar?.ortamlar?.coolify ?? []).filter(p => p.kurum === kurum).map(p => p.id).slice(0, 50);
}

export function panoKur(
  ayar: OfisYaml | null,
  gizli: boolean,
  // `klonlu`: YAML'da yol yok ama envanterde yerel klon kaydı var (kusur 38).
  // `canli`: onaylı YAML + mevcut Coolify gözleminden kurulan satır (yasam/canli.ts).
  bilgi: (id: string, proje: ProjeTanimi) => {
    git: GitGozlemi | null;
    ipucu: YasamIpucu | null;
    klonlu?: boolean;
    canli?: PanoCanli | null;
    yol?: string | null;
    klasorDurumu?: PanoKlasorDurumu;
  },
): ProjePanoSonucu {
  const kurumKimlikleri = new Map<string, string>();
  let kurumNo = 0;
  const kurumlar = Object.entries(ayar?.kurumlar ?? {}).map(([id, k], i) => {
    const gorunenId = gizli ? `kurum-pano-${i + 1}` : id;
    kurumKimlikleri.set(id, gorunenId);
    return { id: gorunenId, ad: gizli ? (k.takmaAd ?? `Kurum ${++kurumNo}`) : k.ad, renk: k.renk ?? null };
  });
  const ipuclari: YasamIpucu[] = [];
  let projeNo = 0;
  const projeler = Object.entries(ayar?.projeler ?? {}).map(([id, p], i) => {
    const gorunenId = gizli ? `proje-pano-${i + 1}` : id;
    const { git, ipucu, klonlu, canli, yol, klasorDurumu } = bilgi(id, p);
    if (ipucu) ipuclari.push({ ...ipucu, projeId: gorunenId });
    return {
      id: gorunenId, ad: gizli ? (p.takmaAd ?? `Proje ${++projeNo}`) : (p.ad ?? id),
      kurumId: kurumKimlikleri.get(p.kurum) ?? (gizli ? 'atanmamis' : p.kurum), durum: projeDurumu(p),
      yerel: p.yol !== undefined || klonlu === true, hassas: p.hassas === true, repo: gizli ? null : (p.repoId ?? null),
      geciciBitis: gizli ? null : (p.geciciBitis ?? null), gitYok: git?.gitYok === true, sonCommit: git?.sonCommit ?? null,
      canli: canli ?? null,
      yol: gizli ? null : (yol ?? null),
      klasorDurumu: klasorDurumu ?? 'yok',
      coolifyPanel: gizli ? null : (p.canli?.coolify?.panel ?? null),
      coolifyUygulamaVar: gizli ? false : (p.canli?.coolify?.uuid !== undefined || p.canli?.coolify?.uygulama !== undefined),
      coolifyUygulamaAd: gizli ? null : (p.canli?.coolify?.uygulama?.slice(0, 160) ?? null),
      coolifySecenekleri: gizli ? [] : coolifySecenekleri(ayar, p.kurum),
    };
  });
  return { gizli, kurumlar, projeler, ipuclari };
}
